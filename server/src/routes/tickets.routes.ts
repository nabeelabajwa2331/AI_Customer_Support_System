import { Router, type Request } from 'express';
import type { ZodType, z } from 'zod';

import { AppError, validationFailedFromZod } from '../lib/errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { ticketRateLimiter } from '../middleware/rateLimits.js';
import { validateBody } from '../middleware/validate.js';
import {
  createTicketSchema,
  listTicketsQuerySchema,
  ticketIdParamsSchema,
  ticketMessageSchema,
  updateTicketSchema,
  type CreateTicketInput,
  type TicketMessageInput,
  type UpdateTicketBody,
} from '../schemas/tickets.schemas.js';
import { ownsConversation } from '../services/conversation.service.js';
import {
  addTicketMessage,
  escalateConversation,
  getTicket,
  listStaff,
  listTickets,
  updateTicket,
} from '../services/tickets.service.js';

export const ticketsRouter = Router();

function parse<S extends ZodType>(schema: S, value: unknown): z.infer<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw validationFailedFromZod(parsed.error);
  return parsed.data;
}

const ticketId = (req: Request) => parse(ticketIdParamsSchema, req.params).id;
const viewer = (req: Request) => ({ id: req.user!.id, role: req.user!.role });

// "Talk to a person" from the assistant. Any signed-in user may escalate their
// own conversation; the server decides the reason from the conversation.
ticketsRouter.post(
  '/',
  authenticate,
  ticketRateLimiter,
  validateBody(createTicketSchema),
  async (req, res) => {
    const { conversationId, note } = req.body as CreateTicketInput;
    if (!(await ownsConversation(req.user!.id, conversationId))) {
      throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    }

    const result = await escalateConversation({
      customerId: req.user!.id,
      conversationId,
      reason: null,
      trigger: 'customer',
      note,
    });
    res.status(result.alreadyOpen ? 200 : 201).json({ success: true, ...result });
  },
);

ticketsRouter.get('/', authenticate, async (req, res) => {
  const result = await listTickets(viewer(req), parse(listTicketsQuerySchema, req.query));
  res.status(200).json({ success: true, ...result });
});

// Declared before "/:id" so "staff" is not parsed as a ticket id.
ticketsRouter.get('/staff', authenticate, authorize('ADMIN', 'SUPPORT_AGENT'), async (_req, res) => {
  res.status(200).json({ success: true, staff: await listStaff() });
});

ticketsRouter.get('/:id', authenticate, async (req, res) => {
  res.status(200).json({ success: true, ticket: await getTicket(viewer(req), ticketId(req)) });
});

ticketsRouter.post(
  '/:id/messages',
  authenticate,
  ticketRateLimiter,
  validateBody(ticketMessageSchema),
  async (req, res) => {
    const { body } = req.body as TicketMessageInput;
    const message = await addTicketMessage(viewer(req), ticketId(req), body);
    res.status(201).json({ success: true, message });
  },
);

ticketsRouter.patch(
  '/:id',
  authenticate,
  authorize('ADMIN', 'SUPPORT_AGENT'),
  validateBody(updateTicketSchema),
  async (req, res) => {
    const ticket = await updateTicket(viewer(req), ticketId(req), req.body as UpdateTicketBody);
    res.status(200).json({ success: true, ticket });
  },
);
