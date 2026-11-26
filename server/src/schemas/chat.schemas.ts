import { z } from 'zod';

export const chatQuestionSchema = z.object({
  question: z.string().trim().min(1, 'Question is required'),
  // Omitted for the first question of a new chat.
  conversationId: z.string().uuid('Invalid conversation id').optional(),
});

export type ChatQuestionInput = z.infer<typeof chatQuestionSchema>;
