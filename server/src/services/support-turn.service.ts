// One customer message, handled the same way on every channel (web chat,
// Telegram, ...): hand sensitive cases to a person before any model runs,
// otherwise answer from evidence with the conversation's history, and log the
// turn for analytics and ticket transcripts. Channels only differ in how they
// receive the message and present the result.
import type { EscalationReason, TicketStatus } from '@prisma/client';

import { escalationReply } from '../ai/answer-phrases.js';
import { answerCustomerQuestion } from '../ai/chat.service.js';
import type { ChatAnswer } from '../ai/chat.service.js';
import { MAX_HISTORY_TURNS } from '../ai/history.js';
import { detectEscalation } from '../escalation/detector.js';
import { AppError } from '../lib/errors.js';
import { outcomeFor, recordChat, shouldSuggestEscalation } from './chat-log.service.js';
import { loadConversationHistory } from './conversation.service.js';
import { escalateConversation } from './tickets.service.js';

/** Placeholder answer stored in the ticket transcript for an escalated turn. */
const ESCALATED_TRANSCRIPT_ANSWER = '(Handed to the support team without an automated answer.)';

export type TurnEscalation =
  | {
      status: 'created' | 'existing';
      reason: EscalationReason;
      ticket: { id: string; number: number; status: TicketStatus };
    }
  | { status: 'suggested' };

export interface SupportTurnResult extends ChatAnswer {
  chatLogId: string | null;
  escalation?: TurnEscalation;
}

export interface SupportTurnInput {
  /** The authenticated customer. Account lookups are scoped to this id. */
  userId: string;
  /** A conversation owned by `userId`. */
  conversationId: string;
  question: string;
}

/**
 * Handles one customer message. Throws ESCALATION_FAILED (500) when a
 * sensitive case could not be handed over, and rethrows answer failures
 * (retrieval or model errors) after logging them as FAILED.
 */
export async function handleSupportTurn(input: SupportTurnInput): Promise<SupportTurnResult> {
  const { userId, conversationId, question } = input;
  const started = performance.now();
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
        `[support] Escalation failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      await recordChat({ userId, question, conversationId, latencyMs: elapsed() });
      throw new AppError(
        500,
        'ESCALATION_FAILED',
        'We could not reach the support team just now. Please try again in a moment.',
      );
    }

    const answer = escalationReply(
      escalation.reason,
      escalation.ticket.number,
      escalation.alreadyOpen,
    );
    const chatLogId = await recordChat({
      userId,
      question,
      conversationId,
      outcome: 'ESCALATED',
      latencyMs: elapsed(),
      result: { answer, sources: [], findings: [] },
    });

    return {
      answer,
      sources: [],
      findings: [],
      chatLogId,
      escalation: {
        status: escalation.alreadyOpen ? 'existing' : 'created',
        reason: escalation.reason,
        ticket: escalation.ticket,
      },
    };
  }

  let result: ChatAnswer;
  try {
    // Earlier turns let follow-ups ("has it shipped?") be understood. A
    // history read failure only loses context; it never blocks the answer.
    const history = await loadConversationHistory(conversationId, MAX_HISTORY_TURNS).catch(
      () => [],
    );
    result = await answerCustomerQuestion(question, { userId, history });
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

  return {
    ...result,
    chatLogId,
    ...(shouldSuggestEscalation(outcome, result.findings ?? [])
      ? { escalation: { status: 'suggested' as const } }
      : {}),
  };
}
