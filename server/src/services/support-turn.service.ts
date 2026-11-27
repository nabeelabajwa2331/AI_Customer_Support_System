// Shared by every channel (web chat, Telegram).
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
  userId: string;
  /** Must be owned by `userId`. */
  conversationId: string;
  question: string;
}

export async function handleSupportTurn(input: SupportTurnInput): Promise<SupportTurnResult> {
  const { userId, conversationId, question } = input;
  const started = performance.now();
  const elapsed = () => performance.now() - started;

  // Sensitive cases go to a person before any model is involved.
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
