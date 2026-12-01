// Best effort: a WhatsApp failure never affects the staff action. WhatsApp
// only allows free-form messages within 24 hours of the customer's last
// message, so later notices fail and are logged.
import { prisma } from '../../lib/prisma.js';
import { sendText } from './whatsapp.client.js';
import { whatsappEnabled } from './whatsapp.config.js';

const OPT_OUT = 'Reply STOP to stop messages from us.';

async function notify(ticketId: string, text: (number: number) => string): Promise<void> {
  if (!whatsappEnabled()) return;
  try {
    const ticket = await prisma.ticket.findUnique({
      where: { id: ticketId },
      select: { number: true, customer: { select: { whatsappNumber: true } } },
    });
    const to = ticket?.customer.whatsappNumber;
    if (to) await sendText(to, `${text(ticket.number)}\n\n${OPT_OUT}`);
  } catch (error) {
    console.error(
      `[whatsapp] Could not notify a customer: ${error instanceof Error ? error.message : 'unknown error'}`,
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
