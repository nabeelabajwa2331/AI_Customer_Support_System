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

/** True when `conversationId` exists and belongs to `userId`. */
export async function ownsConversation(userId: string, conversationId: string): Promise<boolean> {
  const found = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    select: { id: true },
  });
  return found !== null;
}
