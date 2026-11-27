import { Router } from 'express';

import { authenticate } from '../middleware/authenticate.js';
import { chatRateLimiter } from '../middleware/rateLimits.js';
import { validateBody } from '../middleware/validate.js';
import { chatQuestionSchema, type ChatQuestionInput } from '../schemas/chat.schemas.js';
import { resolveConversation } from '../services/conversation.service.js';
import { handleSupportTurn } from '../services/support-turn.service.js';

export const chatRouter = Router();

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
