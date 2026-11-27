import { prisma } from '../lib/prisma.js';

// An unknown or foreign id starts a new conversation, so ids cannot be probed.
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

/** Oldest first. */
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

export const TELEGRAM_CONVERSATION_IDLE_MS = 24 * 60 * 60 * 1000;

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

export async function ownsConversation(userId: string, conversationId: string): Promise<boolean> {
  const found = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    select: { id: true },
  });
  return found !== null;
}
