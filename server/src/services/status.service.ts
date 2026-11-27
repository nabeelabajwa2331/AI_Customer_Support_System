import { AppError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import type { CreateIncidentInput, UpdateIncidentInput } from '../schemas/status.schemas.js';

export const MAX_LISTED_INCIDENTS = 50;

const publicSelect = {
  id: true,
  title: true,
  message: true,
  component: true,
  impact: true,
  status: true,
  startedAt: true,
  resolvedAt: true,
  updatedAt: true,
} as const;

const staffSelect = { ...publicSelect, createdBy: { select: { id: true, name: true } } } as const;

export function listIncidents(options: { staff: boolean; includeResolved: boolean }) {
  return prisma.serviceIncident.findMany({
    where: options.staff && options.includeResolved ? {} : { status: { not: 'RESOLVED' } },
    orderBy: [{ resolvedAt: { sort: 'desc', nulls: 'first' } }, { startedAt: 'desc' }],
    take: MAX_LISTED_INCIDENTS,
    select: options.staff ? staffSelect : publicSelect,
  });
}

export function createIncident(createdById: string, input: CreateIncidentInput) {
  return prisma.serviceIncident.create({
    data: {
      title: input.title,
      message: input.message,
      component: input.component || null,
      impact: input.impact,
      status: input.status,
      createdById,
    },
    select: staffSelect,
  });
}

export async function updateIncident(id: string, input: UpdateIncidentInput) {
  const current = await prisma.serviceIncident.findUnique({
    where: { id },
    select: { status: true },
  });
  if (!current) throw new AppError(404, 'INCIDENT_NOT_FOUND', 'Incident not found');

  return prisma.serviceIncident.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.message !== undefined ? { message: input.message } : {}),
      ...(input.component !== undefined ? { component: input.component || null } : {}),
      ...(input.impact !== undefined ? { impact: input.impact } : {}),
      ...(input.status !== undefined
        ? {
            status: input.status,
            resolvedAt:
              input.status === 'RESOLVED'
                ? current.status === 'RESOLVED'
                  ? undefined
                  : new Date()
                : null,
          }
        : {}),
    },
    select: staffSelect,
  });
}
