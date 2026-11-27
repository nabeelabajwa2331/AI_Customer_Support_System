// Tells a customer on Telegram when staff reply to or resolve their request.
// Best effort: a Telegram failure is logged and never affects the staff action.
import { prisma } from '../../lib/prisma.js';
import { sendMessage } from './telegram.client.js';
import { telegramEnabled } from './telegram.config.js';

async function customerChat(ticketId: string) {
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: { number: true, customer: { select: { telegramChatId: true } } },
  });
  const chatId = ticket?.customer.telegramChatId;
  return chatId ? { chatId, number: ticket.number } : null;
}

async function notify(ticketId: string, text: (number: number) => string): Promise<void> {
  if (!telegramEnabled()) return;
  try {
    const target = await customerChat(ticketId);
    if (target) await sendMessage(target.chatId, text(target.number));
  } catch (error) {
    console.error(
      `[telegram] Could not notify a customer: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
  }
}

export function notifyStaffReply(ticketId: string, body: string): Promise<void> {
  return notify(
    ticketId,
    (number) =>
      `Support team replied to your request #${number}:\n\n${body}\n\nReply here to answer them.`,
  );
}

export function notifyResolved(ticketId: string): Promise<void> {
  return notify(
    ticketId,
    (number) =>
      `Your request #${number} has been marked as resolved. If you still need help, just send a message here.`,
  );
}
