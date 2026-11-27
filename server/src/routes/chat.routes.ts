import { Router } from 'express';

import { authenticate } from '../middleware/authenticate.js';
import { chatRateLimiter } from '../middleware/rateLimits.js';
import { validateBody } from '../middleware/validate.js';
import { chatQuestionSchema, type ChatQuestionInput } from '../schemas/chat.schemas.js';
import { resolveConversation } from '../services/conversation.service.js';
import { handleSupportTurn } from '../services/support-turn.service.js';

export const chatRouter = Router();

// The web chat channel. The knowledge base is global, so every authenticated
// role may ask questions. Account lookups use only the authenticated user's id
// (never request input), so a customer can only ever be shown their own
// records. The decision logic is shared with the other channels.
chatRouter.post(
  '/',
  authenticate,
  chatRateLimiter,
  validateBody(chatQuestionSchema),
  async (req, res) => {
    const { question, conversationId: requested } = req.body as ChatQuestionInput;
    const conversationId = await resolveConversation(req.user!.id, requested);

    const { chatLogId, escalation, ...result } = await handleSupportTurn({
      userId: req.user!.id,
      conversationId,
      question,
    });

    res.status(200).json({
      success: true,
      ...result,
      conversationId,
      chatLogId,
      ...(escalation ? { escalation } : {}),
    });
  },
);
