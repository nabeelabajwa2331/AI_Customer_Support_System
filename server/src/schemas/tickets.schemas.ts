import { z } from 'zod';

const status = z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED']);
const priority = z.enum(['NORMAL', 'HIGH', 'URGENT']);

export const MAX_TICKET_MESSAGE_LENGTH = 4_000;

export const ticketIdParamsSchema = z.object({ id: z.string().uuid('Invalid request id') });

export const createTicketSchema = z.object({
  conversationId: z.string().uuid('Invalid conversation id'),
  note: z.string().trim().max(MAX_TICKET_MESSAGE_LENGTH).optional(),
});

export const listTicketsQuerySchema = z.object({
  status: status.optional(),
  assigned: z.enum(['me', 'none']).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const ticketMessageSchema = z.object({
  body: z.string().trim().min(1, 'Message is required').max(MAX_TICKET_MESSAGE_LENGTH),
});

export const updateTicketSchema = z
  .object({
    status: status.optional(),
    priority: priority.optional(),
    assignedToId: z.string().uuid('Invalid staff id').nullable().optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'Nothing to update',
  });

export type CreateTicketInput = z.infer<typeof createTicketSchema>;
export type TicketMessageInput = z.infer<typeof ticketMessageSchema>;
export type UpdateTicketBody = z.infer<typeof updateTicketSchema>;
