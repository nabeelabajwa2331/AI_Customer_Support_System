// No customer data, so not user-scoped.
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

export const MAX_ACTIVE_INCIDENTS = 5;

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
