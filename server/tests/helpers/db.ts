import { prisma } from '../../src/lib/prisma.js';

// Clears application rows between tests (isolated test schema only).
export async function resetDatabase(): Promise<void> {
  await prisma.ticketMessage.deleteMany();
  await prisma.ticket.deleteMany();
  await prisma.chatLog.deleteMany();
  await prisma.conversation.deleteMany();
  await prisma.refund.deleteMany();
  await prisma.order.deleteMany();
  await prisma.serviceIncident.deleteMany();
  await prisma.telegramLinkCode.deleteMany();
  await prisma.apiKey.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.user.deleteMany();
}
