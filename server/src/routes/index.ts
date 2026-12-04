import { Router } from 'express';
import { knowledgeRouter } from './knowledge.routes.js';

import { adminRouter } from './admin.routes.js';
import { authRouter } from './auth.routes.js';
import { chatRouter } from './chat.routes.js';
import { healthRouter } from './health.routes.js';
import { statusRouter } from './status.routes.js';
import {
  apiKeysRouter,
  integrationsRouter,
  ordersImportRouter,
  ordersRouter,
} from './integrations.routes.js';
import { telegramRouter } from './telegram.routes.js';
import { ticketsRouter } from './tickets.routes.js';

export const apiRouter = Router();

apiRouter.use(healthRouter); // GET /api/health
apiRouter.use('/auth', authRouter); // /api/auth/*
apiRouter.use('/admin', adminRouter); // /api/admin/*
apiRouter.use('/knowledge', knowledgeRouter); // /api/knowledge/*
apiRouter.use('/chat', chatRouter); // POST /api/chat
apiRouter.use('/tickets', ticketsRouter); // /api/tickets/*
apiRouter.use('/status', statusRouter); // /api/status, /api/status/incidents/*
apiRouter.use('/telegram', telegramRouter); // /api/telegram/webhook, /api/telegram/link*
apiRouter.use('/integrations', integrationsRouter); // POST /api/integrations/orders (API key)
apiRouter.use('/admin/api-keys', apiKeysRouter); // admin key management
apiRouter.use('/admin/orders/import', ordersImportRouter); // admin CSV upload
apiRouter.use('/orders', ordersRouter); // POST /api/orders/claim
