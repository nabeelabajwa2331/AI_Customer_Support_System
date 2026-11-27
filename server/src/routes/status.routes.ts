import { Router, type Request } from 'express';

import { validationFailedFromZod } from '../lib/errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { authorize } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import {
  createIncidentSchema,
  incidentIdParamsSchema,
  listIncidentsQuerySchema,
  updateIncidentSchema,
  type CreateIncidentInput,
  type UpdateIncidentInput,
} from '../schemas/status.schemas.js';
import { createIncident, listIncidents, updateIncident } from '../services/status.service.js';

export const statusRouter = Router();

const isStaff = (req: Request) => req.user!.role === 'ADMIN' || req.user!.role === 'SUPPORT_AGENT';

// Any signed-in user sees current problems; staff also see who recorded them
// and, on request, resolved ones.
statusRouter.get('/', authenticate, async (req, res) => {
  const parsed = listIncidentsQuerySchema.safeParse(req.query);
  if (!parsed.success) throw validationFailedFromZod(parsed.error);

  const incidents = await listIncidents({
    staff: isStaff(req),
    includeResolved: parsed.data.include === 'resolved',
  });
  res.status(200).json({ success: true, incidents });
});

statusRouter.post(
  '/incidents',
  authenticate,
  authorize('ADMIN', 'SUPPORT_AGENT'),
  validateBody(createIncidentSchema),
  async (req, res) => {
    const incident = await createIncident(req.user!.id, req.body as CreateIncidentInput);
    res.status(201).json({ success: true, incident });
  },
);

statusRouter.patch(
  '/incidents/:id',
  authenticate,
  authorize('ADMIN', 'SUPPORT_AGENT'),
  validateBody(updateIncidentSchema),
  async (req, res) => {
    const params = incidentIdParamsSchema.safeParse(req.params);
    if (!params.success) throw validationFailedFromZod(params.error);

    const incident = await updateIncident(params.data.id, req.body as UpdateIncidentInput);
    res.status(200).json({ success: true, incident });
  },
);
