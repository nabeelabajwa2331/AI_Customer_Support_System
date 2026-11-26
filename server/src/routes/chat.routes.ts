import { Router } from 'express';

import { escalationReply } from '../ai/answer-phrases.js';
import { answerCustomerQuestion } from '../ai/chat.service.js';
import { detectEscalation } from '../escalation/detector.js';
import { AppError } from '../lib/errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { chatRateLimiter } from '../middleware/rateLimits.js';
import { validateBody } from '../middleware/validate.js';
import { chatQuestionSchema, type ChatQuestionInput } from '../schemas/chat.schemas.js';
import { outcomeFor, recordChat, shouldSuggestEscalation } from '../services/chat-log.service.js';
import { resolveConversation } from '../services/conversation.service.js';
import { escalateConversation } from '../services/tickets.service.js';

export const chatRouter = Router();

/** Placeholder answer stored in the ticket transcript for an escalated turn. */
const ESCALATED_TRANSCRIPT_ANSWER = '(Handed to the support team without an automated answer.)';

// The knowledge base is global, so every authenticated role may ask questions.
// Account lookups use only the authenticated user's id (never request input),
// so a customer can only ever be shown their own records.
// Every question is logged (outcome, sources, investigations, latency) for
// staff analytics and ticket transcripts.
chatRouter.post(
  '/',
  authenticate,
  chatRateLimiter,
  validateBody(chatQuestionSchema),
  async (req, res) => {
    const { question, conversationId: requested } = req.body as ChatQuestionInput;
    const userId = req.user!.id;
    const started = performance.now();
    const conversationId = await resolveConversation(userId, requested);
    const elapsed = () => performance.now() - started;

    // Security, safety, disputes, legal threats and "talk to a person" go to a
    // human before any model is involved.
    const trigger = detectEscalation(question);
    if (trigger) {
      let escalation: Awaited<ReturnType<typeof escalateConversation>>;
      try {
        escalation = await escalateConversation({
          customerId: userId,
          conversationId,
          reason: trigger.reason,
          priority: trigger.priority,
          trigger: 'automatic',
          pendingTurn: { question, answer: ESCALATED_TRANSCRIPT_ANSWER },
        });
      } catch (error) {
        console.error(
          `[chat] Escalation failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
        await recordChat({ userId, question, conversationId, latencyMs: elapsed() });
        throw new AppError(
          500,
          'ESCALATION_FAILED',
          'We could not reach the support team just now. Please try again in a moment.',
        );
      }

      const answer = escalationReply(escalation.reason, escalation.ticket.number, escalation.alreadyOpen);
      const chatLogId = await recordChat({
        userId,
        question,
        conversationId,
        outcome: 'ESCALATED',
        latencyMs: elapsed(),
        result: { answer, sources: [], findings: [] },
      });

      res.status(200).json({
        success: true,
        answer,
        sources: [],
        findings: [],
        conversationId,
        chatLogId,
        escalation: {
          status: escalation.alreadyOpen ? 'existing' : 'created',
          reason: escalation.reason,
          ticket: escalation.ticket,
        },
      });
      return;
    }

    let result: Awaited<ReturnType<typeof answerCustomerQuestion>>;
    try {
      result = await answerCustomerQuestion(question, { userId });
    } catch (error) {
      await recordChat({ userId, question, conversationId, latencyMs: elapsed() });
      throw error;
    }

    const outcome = outcomeFor(result);
    const chatLogId = await recordChat({
      userId,
      question,
      conversationId,
      outcome,
      latencyMs: elapsed(),
      result,
    });

    res.status(200).json({
      success: true,
      ...result,
      conversationId,
      chatLogId,
      ...(shouldSuggestEscalation(outcome, result.findings ?? [])
        ? { escalation: { status: 'suggested' } }
        : {}),
    });
  },
);
