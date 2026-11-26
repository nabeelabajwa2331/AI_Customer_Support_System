import type { ChatOutcome } from '@prisma/client';

import { ACTION_UNAVAILABLE_PHRASE, NOT_SPECIFIED_PHRASE } from '../ai/answer-phrases.js';
import { prisma } from '../lib/prisma.js';

interface LoggedSource {
  documentId: string;
  similarity: number;
}

interface LoggedFinding {
  step: string;
  status?: string;
  label?: string;
}

const UNRESOLVED_OUTCOMES: ChatOutcome[] = [
  'NOT_SPECIFIED',
  'NO_EVIDENCE',
  'ACTION_UNAVAILABLE',
  'FAILED',
];

/**
 * True when the customer should be offered a person: the assistant could not
 * answer or act, or part of their records could not be checked.
 */
export function shouldSuggestEscalation(outcome: ChatOutcome, findings: LoggedFinding[]): boolean {
  return UNRESOLVED_OUTCOMES.includes(outcome) || findings.some((f) => f.status === 'unavailable');
}

/**
 * Classifies an answer from the facts the chat pipeline already guarantees:
 * no sources and no account lookup means the relevance gate answered without
 * the model, and the fixed phrases mark action requests and unanswered questions.
 */
export function classifyOutcome(
  answer: string,
  sourceCount: number,
  investigationCount = 0,
): ChatOutcome {
  if (sourceCount === 0 && investigationCount === 0) return 'NO_EVIDENCE';
  if (answer.startsWith(ACTION_UNAVAILABLE_PHRASE)) return 'ACTION_UNAVAILABLE';
  if (answer.includes(NOT_SPECIFIED_PHRASE)) return 'NOT_SPECIFIED';
  return 'ANSWERED';
}

export interface ChatLogInput {
  userId: string;
  question: string;
  latencyMs: number;
  conversationId?: string;
  /** Overrides the derived outcome (e.g. ESCALATED). */
  outcome?: ChatOutcome;
  /** Omitted when the request failed. */
  result?: { answer: string; sources: LoggedSource[]; findings?: LoggedFinding[] };
}

/** Outcome for a result, as recordChat would store it. */
export function outcomeFor(result: ChatLogInput['result']): ChatOutcome {
  if (!result) return 'FAILED';
  const investigations = new Set((result.findings ?? []).map((f) => f.step));
  return classifyOutcome(result.answer, result.sources.length, investigations.size);
}

/**
 * Records one question for staff analytics and ticket transcripts. Best
 * effort: a logging failure is reported in the server log but never changes
 * the customer's response. Returns the new row's id, or null if it failed.
 */
export async function recordChat(input: ChatLogInput): Promise<string | null> {
  const sources = input.result?.sources ?? [];
  const findings = input.result?.findings ?? [];
  const investigations = [...new Set(findings.map((f) => f.step))];

  try {
    const row = await prisma.chatLog.create({
      data: {
        userId: input.userId,
        question: input.question,
        answer: input.result?.answer ?? null,
        outcome: input.outcome ?? outcomeFor(input.result),
        sourceCount: sources.length,
        topSimilarity: sources.length > 0 ? Math.max(...sources.map((s) => s.similarity)) : null,
        documentIds: [...new Set(sources.map((s) => s.documentId))],
        investigations,
        findings: findings.length
          ? findings.map(({ step, status, label }) => ({ step, status, label }))
          : undefined,
        latencyMs: Math.max(0, Math.round(input.latencyMs)),
        conversationId: input.conversationId ?? null,
      },
      select: { id: true },
    });
    return row.id;
  } catch (error) {
    console.error(
      `[chat-log] Could not record a question: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
    return null;
  }
}
