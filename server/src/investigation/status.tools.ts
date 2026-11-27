// Read-only access to operational evidence: known service incidents that staff
// have recorded. Contains no customer data, so it is not user-scoped.
import type { IncidentImpact, IncidentStatus } from '@prisma/client';

import { prisma } from '../lib/prisma.js';

export interface IncidentRecord {
  title: string;
  message: string;
  component: string | null;
  impact: IncidentImpact;
  status: IncidentStatus;
  startedAt: Date;
  updatedAt: Date;
}

/** Most incidents the assistant reads for one question. */
export const MAX_ACTIVE_INCIDENTS = 5;

/** Unresolved incidents, most recently started first. */
export function listActiveIncidents(): Promise<IncidentRecord[]> {
  return prisma.serviceIncident.findMany({
    where: { status: { not: 'RESOLVED' } },
    orderBy: { startedAt: 'desc' },
    take: MAX_ACTIVE_INCIDENTS,
    select: {
      title: true,
      message: true,
      component: true,
      impact: true,
      status: true,
      startedAt: true,
      updatedAt: true,
    },
  });
}
