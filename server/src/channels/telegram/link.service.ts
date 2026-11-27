// Link codes are single-use, short-lived and stored only as SHA-256 hashes.
import { createHash, randomInt } from 'node:crypto';

import { prisma } from '../../lib/prisma.js';

// No 0/O or 1/I, so codes are easy to type.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const LINK_CODE_LENGTH = 8;
export const LINK_CODE_TTL_MS = 10 * 60 * 1000;

const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');

export function normalizeLinkCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]+/g, '');
}

export async function createLinkCode(
  userId: string,
  now: Date = new Date(),
): Promise<{ code: string; expiresAt: Date }> {
  let code = '';
  for (let i = 0; i < LINK_CODE_LENGTH; i += 1)
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  const expiresAt = new Date(now.getTime() + LINK_CODE_TTL_MS);

  await prisma.$transaction([
    prisma.telegramLinkCode.deleteMany({ where: { userId } }),
    prisma.telegramLinkCode.create({ data: { userId, codeHash: hashCode(code), expiresAt } }),
  ]);

  return { code, expiresAt };
}

/** Null for unknown, used or expired codes. Moves the chat if it was linked elsewhere. */
export async function redeemLinkCode(
  chatId: string,
  rawCode: string,
  now: Date = new Date(),
): Promise<{ id: string; name: string } | null> {
  const code = normalizeLinkCode(rawCode);
  if (code.length !== LINK_CODE_LENGTH) return null;

  return prisma.$transaction(async (tx) => {
    const found = await tx.telegramLinkCode.findUnique({
      where: { codeHash: hashCode(code) },
      select: { id: true, userId: true, expiresAt: true },
    });
    if (!found) return null;

    // Single use, even when expired. A concurrent redemption deletes nothing.
    const { count } = await tx.telegramLinkCode.deleteMany({ where: { id: found.id } });
    if (count === 0 || found.expiresAt <= now) return null;

    await tx.user.updateMany({
      where: { telegramChatId: chatId, NOT: { id: found.userId } },
      data: { telegramChatId: null },
    });
    return tx.user.update({
      where: { id: found.userId },
      data: { telegramChatId: chatId },
      select: { id: true, name: true },
    });
  });
}

export async function findLinkedUser(chatId: string) {
  return prisma.user.findUnique({
    where: { telegramChatId: chatId },
    select: { id: true, name: true },
  });
}

export async function unlinkTelegram(
  where: { chatId: string } | { userId: string },
): Promise<boolean> {
  const { count } = await prisma.user.updateMany({
    where:
      'chatId' in where
        ? { telegramChatId: where.chatId }
        : { id: where.userId, telegramChatId: { not: null } },
    data: { telegramChatId: null },
  });
  return count > 0;
}

export async function isTelegramLinked(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { telegramChatId: true },
  });
  return Boolean(user?.telegramChatId);
}
