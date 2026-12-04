import { Router, type Request, type RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import multer from 'multer';

import { isTest } from '../config/env.js';
import { AppError, validationFailedFromZod } from '../lib/errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import {
  apiKeyIdParamsSchema,
  claimOrderSchema,
  createApiKeySchema,
  integrationOrdersSchema,
  type IntegrationOrderInput,
} from '../schemas/integrations.schemas.js';
import {
  authenticateApiKey,
  claimOrder,
  createApiKey,
  listApiKeys,
  revokeApiKey,
  syncOrders,
} from '../services/integrations.service.js';
import { importOrdersCsv } from '../services/orders-import.service.js';

/** For the store's systems: authenticated with an API key, not a user session. */
export const integrationsRouter = Router();

const keyRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest,
  keyGenerator: (req) => req.get('authorization') ?? ipKeyGenerator(req.ip ?? ''),
  handler: (_req, res) => {
    res.status(429).json({ success: false, code: 'RATE_LIMITED', message: 'Too many requests.' });
  },
});

const requireApiKey: RequestHandler = async (req, _res, next) => {
  const header = req.get('authorization') ?? '';
  const key = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!key || !(await authenticateApiKey(key))) {
    next(new AppError(401, 'INVALID_API_KEY', 'A valid API key is required.'));
    return;
  }
  next();
};

integrationsRouter.post(
  '/orders',
  keyRateLimiter,
  requireApiKey,
  validateBody(integrationOrdersSchema),
  async (req, res) => {
    const results = await syncOrders((req.body as { orders: IntegrationOrderInput[] }).orders);
    res.status(200).json({ success: true, results });
  },
);

/** Admin management of the keys above. */
export const apiKeysRouter = Router();

apiKeysRouter.use(authenticate, authorize('ADMIN'));

apiKeysRouter.get('/', async (_req, res) => {
  res.status(200).json({ success: true, keys: await listApiKeys() });
});

apiKeysRouter.post('/', validateBody(createApiKeySchema), async (req, res) => {
  const key = await createApiKey((req.body as { name: string }).name, req.user!.id);
  res.status(201).json({ success: true, apiKey: key });
});

apiKeysRouter.delete('/:id', async (req: Request, res) => {
  const parsed = apiKeyIdParamsSchema.safeParse(req.params);
  if (!parsed.success) throw validationFailedFromZod(parsed.error);
  await revokeApiKey(parsed.data.id);
  res.status(200).json({ success: true });
});

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!file.originalname.toLowerCase().endsWith('.csv')) {
      callback(new AppError(400, 'CSV_ONLY', 'Upload a .csv file.'));
      return;
    }
    callback(null, true);
  },
});

/** Admin upload of orders as a CSV file. */
export const ordersImportRouter = Router();

ordersImportRouter.post(
  '/',
  authenticate,
  authorize('ADMIN'),
  csvUpload.single('file'),
  async (req, res) => {
    if (!req.file)
      throw new AppError(400, 'CSV_MISSING', 'Choose a CSV file using the "file" field.');
    const results = await importOrdersCsv(req.file.buffer.toString('utf8'));
    res.status(200).json({ success: true, results });
  },
);

/** A signed-in customer attaches an order with the store's claim link. */
export const ordersRouter = Router();

ordersRouter.post('/claim', authenticate, validateBody(claimOrderSchema), async (req, res) => {
  const result = await claimOrder(req.user!.id, (req.body as { token: string }).token);
  res.status(200).json({ success: true, ...result });
});
