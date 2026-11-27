import { z } from 'zod';

const impact = z.enum(['DEGRADED', 'PARTIAL_OUTAGE', 'MAJOR_OUTAGE']);
const status = z.enum(['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED']);

export const incidentIdParamsSchema = z.object({ id: z.string().uuid('Invalid incident id') });

export const listIncidentsQuerySchema = z.object({
  /** Staff only: include resolved incidents. */
  include: z.enum(['resolved']).optional(),
});

export const createIncidentSchema = z.object({
  title: z.string().trim().min(3, 'Title is required').max(200),
  message: z.string().trim().min(3, 'A notice for customers is required').max(2_000),
  component: z.string().trim().max(80).optional(),
  impact: impact.default('DEGRADED'),
  status: status.exclude(['RESOLVED']).default('INVESTIGATING'),
});

export const updateIncidentSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    message: z.string().trim().min(3).max(2_000).optional(),
    component: z.string().trim().max(80).nullable().optional(),
    impact: impact.optional(),
    status: status.optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'Nothing to update',
  });

export type CreateIncidentInput = z.infer<typeof createIncidentSchema>;
export type UpdateIncidentInput = z.infer<typeof updateIncidentSchema>;
