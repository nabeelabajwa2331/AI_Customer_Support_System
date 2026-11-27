import { prisma } from '../lib/prisma.js';

/**
 * Returns the id of the user's conversation to append to. An unknown id, or
 * one owned by someone else, silently starts a new conversation instead of
 * failing, so a stale id in the browser never blocks the customer and
 * conversation ids cannot be probed.
 */
export async function resolveConversation(
  userId: string,
  conversationId: string | undefined,
): Promise<string> {
  if (conversationId) {
    const { count } = await prisma.conversation.updateMany({
      where: { id: conversationId, userId },
      data: { updatedAt: new Date() },
    });
    if (count === 1) return conversationId;
  }

  const created = await prisma.conversation.create({ data: { userId }, select: { id: true } });
  return created.id;
}

/**
 * The last `limit` answered turns of a conversation, oldest first, read from
 * the server's own logs (never from the browser). Escalated turns are left
 * out: their questions were never answered by the assistant.
 */
export async function loadConversationHistory(
  conversationId: string,
  limit: number,
): Promise<Array<{ question: string; answer: string | null }>> {
  const logs = await prisma.chatLog.findMany({
    where: { conversationId, answer: { not: null }, outcome: { notIn: ['ESCALATED', 'FAILED'] } },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { question: true, answer: true },
  });
  return logs.reverse();
}

/** A Telegram chat continues its conversation unless it was idle this long. */
export const TELEGRAM_CONVERSATION_IDLE_MS = 24 * 60 * 60 * 1000;

/**
 * The user's current Telegram conversation: the most recent one active within
 * the idle window, or a new one. `fresh` always starts a new one ("/new").
 */
export async function currentTelegramConversation(
  userId: string,
  { fresh = false, now = new Date() }: { fresh?: boolean; now?: Date } = {},
): Promise<string> {
  if (!fresh) {
    const recent = await prisma.conversation.findFirst({
      where: {
        userId,
        channel: 'TELEGRAM',
        updatedAt: { gte: new Date(now.getTime() - TELEGRAM_CONVERSATION_IDLE_MS) },
      },
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });
    if (recent) {
      await prisma.conversation.update({ where: { id: recent.id }, data: { updatedAt: now } });
      return recent.id;
    }
  }

  const created = await prisma.conversation.create({
    data: { userId, channel: 'TELEGRAM' },
    select: { id: true },
  });
  return created.id;
}

/** True when `conversationId` exists and belongs to `userId`. */
export async function ownsConversation(userId: string, conversationId: string): Promise<boolean> {
  const found = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    select: { id: true },
  });
  return found !== null;
}
