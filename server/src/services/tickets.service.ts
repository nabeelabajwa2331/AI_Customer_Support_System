// Human escalation: tickets, their message threads and the access rules.
//
// Access rules (enforced here, not only in routes):
// - A customer sees and replies only to their own tickets. Anyone else's
//   ticket is reported as "not found".
// - Staff (ADMIN, SUPPORT_AGENT) see every ticket, including the staff-only
//   `context` (why it was escalated and the customer's records at the time).
// - Only staff change status, priority and assignment.
import type {
  ChatOutcome,
  EscalationReason,
  Prisma,
  Role,
  TicketPriority,
  TicketStatus,
} from '@prisma/client';

import { investigateAccount } from '../investigation/investigate.js';
import type { InvestigationFinding } from '../investigation/investigate.js';
import { extractOrderNumbers } from '../investigation/planner.js';
import { AppError, validationFailed } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';

export interface Viewer {
  id: string;
  role: Role;
}

export interface TranscriptEntry {
  question: string;
  answer: string | null;
  outcome: ChatOutcome;
  findings: Array<Pick<InvestigationFinding, 'status' | 'label'>>;
  sources: string[];
  at: string;
}

export interface TicketContext {
  reasonText: string;
  /** Escalated by the detector, or by the customer pressing "Talk to a person". */
  trigger: 'automatic' | 'customer';
  /** The customer's orders and account at escalation time (same text the assistant sees). */
  accountSnapshot: string | null;
  accountFindings: InvestigationFinding[];
}

/** Most conversation turns copied into a ticket. */
export const MAX_TRANSCRIPT_TURNS = 30;

const UNRESOLVED_OUTCOMES: ChatOutcome[] = [
  'NOT_SPECIFIED',
  'NO_EVIDENCE',
  'ACTION_UNAVAILABLE',
  'FAILED',
];

const REASON_TEXT: Record<EscalationReason, string> = {
  CUSTOMER_REQUEST: 'The customer asked to talk to a person.',
  UNRESOLVED:
    'The assistant could not fully answer or act on the last question, and the customer asked for help.',
  SECURITY:
    'Possible security issue (account access, fraud or unauthorised activity). The assistant did not answer it.',
  SAFETY: 'Possible safety issue (injury or a dangerous product). The assistant did not answer it.',
  PAYMENT_DISPUTE:
    'Payment dispute (chargeback or duplicate charge). The assistant did not answer it.',
  LEGAL: 'Legal threat or complaint to an authority. The assistant did not answer it.',
};

const PRIORITY_RANK: Record<TicketPriority, number> = { NORMAL: 0, HIGH: 1, URGENT: 2 };

const isStaff = (viewer: Viewer) => viewer.role === 'ADMIN' || viewer.role === 'SUPPORT_AGENT';

function ticketNotFound(): AppError {
  return new AppError(404, 'TICKET_NOT_FOUND', 'Request not found');
}

function subjectFrom(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > 120 ? `${oneLine.slice(0, 117)}...` : oneLine;
}

function asFindings(value: Prisma.JsonValue | null): TranscriptEntry['findings'] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) =>
    item && typeof item === 'object' && !Array.isArray(item) && typeof item.label === 'string'
      ? [{ status: String(item.status) as InvestigationFinding['status'], label: item.label }]
      : [],
  );
}

async function buildTranscript(conversationId: string): Promise<TranscriptEntry[]> {
  const logs = await prisma.chatLog.findMany({
    where: { conversationId },
    orderBy: { createdAt: 'desc' },
    take: MAX_TRANSCRIPT_TURNS,
    select: {
      question: true,
      answer: true,
      outcome: true,
      findings: true,
      documentIds: true,
      createdAt: true,
    },
  });
  logs.reverse();

  const documentIds = [...new Set(logs.flatMap((log) => log.documentIds))];
  const documents = documentIds.length
    ? await prisma.knowledgeDocument.findMany({
        where: { id: { in: documentIds } },
        select: { id: true, title: true },
      })
    : [];
  const titles = new Map(documents.map((doc) => [doc.id, doc.title]));

  return logs.map((log) => ({
    question: log.question,
    answer: log.answer,
    outcome: log.outcome,
    findings: asFindings(log.findings),
    sources: log.documentIds.flatMap((id) => (titles.has(id) ? [titles.get(id)!] : [])),
    at: log.createdAt.toISOString(),
  }));
}

/** The customer's records and known service problems at escalation time, for the agent. Never throws. */
async function snapshotAccount(customerId: string, transcriptText: string) {
  const investigation = await investigateAccount(customerId, transcriptText, new Date(), {
    orderNumbers: extractOrderNumbers(transcriptText),
    recentOrders: true,
    account: true,
    serviceStatus: true,
  });
  const parts = [
    investigation.evidence,
    investigation.statusEvidence ? `Service status\n${investigation.statusEvidence}` : null,
  ].filter((part): part is string => Boolean(part));
  return {
    accountSnapshot: parts.length > 0 ? parts.join('\n\n') : null,
    accountFindings: investigation.findings,
  };
}

export interface EscalateInput {
  customerId: string;
  conversationId: string;
  /** Null when the server should decide from the conversation (button press). */
  reason: EscalationReason | null;
  priority?: TicketPriority;
  trigger: 'automatic' | 'customer';
  /** A turn that is not logged yet (automatic escalation happens before logging). */
  pendingTurn?: { question: string; answer: string };
  /** Optional message from the customer, added to the thread. */
  note?: string;
}

export interface EscalationResult {
  ticket: { id: string; number: number; status: TicketStatus };
  reason: EscalationReason;
  alreadyOpen: boolean;
}

/**
 * Hands a conversation to staff. If the conversation already has an unresolved
 * ticket, the new question or note is added to that ticket instead of opening
 * a duplicate, and its priority is raised if this escalation is more serious.
 */
export async function escalateConversation(input: EscalateInput): Promise<EscalationResult> {
  const transcript = await buildTranscript(input.conversationId);
  if (input.pendingTurn) {
    transcript.push({
      question: input.pendingTurn.question,
      answer: input.pendingTurn.answer,
      outcome: 'ESCALATED',
      findings: [],
      sources: [],
      at: new Date().toISOString(),
    });
  }

  const last = transcript.at(-1);
  const reason: EscalationReason =
    input.reason ??
    (last &&
    (UNRESOLVED_OUTCOMES.includes(last.outcome) ||
      last.findings.some((f) => f.status === 'unavailable'))
      ? 'UNRESOLVED'
      : 'CUSTOMER_REQUEST');
  const priority = input.priority ?? 'NORMAL';
  const followUp = [input.pendingTurn?.question, input.note?.trim()].filter(
    (text): text is string => Boolean(text),
  );

  const open = await prisma.ticket.findFirst({
    where: { conversationId: input.conversationId, status: { not: 'RESOLVED' } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, number: true, status: true, priority: true, reason: true },
  });

  if (open) {
    await prisma.$transaction([
      ...followUp.map((body) =>
        prisma.ticketMessage.create({
          data: { ticketId: open.id, authorId: input.customerId, authorRole: 'CUSTOMER', body },
        }),
      ),
      prisma.ticket.update({
        where: { id: open.id },
        data: {
          transcript: transcript as unknown as Prisma.InputJsonValue,
          ...(PRIORITY_RANK[priority] > PRIORITY_RANK[open.priority] ? { priority } : {}),
        },
      }),
    ]);
    return {
      ticket: { id: open.id, number: open.number, status: open.status },
      reason: open.reason,
      alreadyOpen: true,
    };
  }

  const transcriptText = transcript.map((turn) => turn.question).join('\n');
  const context: TicketContext = {
    reasonText: REASON_TEXT[reason],
    trigger: input.trigger,
    ...(await snapshotAccount(input.customerId, transcriptText)),
  };

  const subjectSource =
    input.trigger === 'automatic' && input.pendingTurn
      ? input.pendingTurn.question
      : (transcript.find((turn) => turn.question)?.question ?? input.note ?? 'Help request');

  const created = await prisma.ticket.create({
    data: {
      customerId: input.customerId,
      conversationId: input.conversationId,
      subject: subjectFrom(subjectSource),
      reason,
      priority,
      transcript: transcript as unknown as Prisma.InputJsonValue,
      context: context as unknown as Prisma.InputJsonValue,
      ...(input.note?.trim()
        ? {
            messages: {
              create: {
                authorId: input.customerId,
                authorRole: 'CUSTOMER',
                body: input.note.trim(),
              },
            },
          }
        : {}),
    },
    select: { id: true, number: true, status: true },
  });

  return { ticket: created, reason, alreadyOpen: false };
}

// ---------------------------------------------------------------------------
// Reading and updating
// ---------------------------------------------------------------------------

export interface ListTicketsQuery {
  status?: TicketStatus;
  /** Staff only: "me" = assigned to the viewer, "none" = unassigned. */
  assigned?: 'me' | 'none';
  page: number;
  pageSize: number;
}

const person = { select: { id: true, name: true } } as const;

export async function listTickets(viewer: Viewer, query: ListTicketsQuery) {
  const staff = isStaff(viewer);
  const where: Prisma.TicketWhereInput = {
    ...(staff ? {} : { customerId: viewer.id }),
    ...(query.status ? { status: query.status } : {}),
    ...(staff && query.assigned === 'me' ? { assignedToId: viewer.id } : {}),
    ...(staff && query.assigned === 'none' ? { assignedToId: null } : {}),
  };

  const [tickets, total, statusGroups] = await Promise.all([
    prisma.ticket.findMany({
      where,
      // Staff work the most urgent, longest-waiting tickets first; customers see newest first.
      orderBy: staff ? [{ priority: 'desc' }, { createdAt: 'asc' }] : [{ createdAt: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        number: true,
        subject: true,
        reason: true,
        priority: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        customer: person,
        assignedTo: person,
        _count: { select: { messages: true } },
      },
    }),
    prisma.ticket.count({ where }),
    prisma.ticket.groupBy({
      by: ['status'],
      where: staff ? {} : { customerId: viewer.id },
      _count: { _all: true },
    }),
  ]);

  const statusCounts: Record<TicketStatus, number> = { OPEN: 0, IN_PROGRESS: 0, RESOLVED: 0 };
  for (const group of statusGroups) statusCounts[group.status] = group._count._all;

  return {
    tickets: tickets.map(({ _count, customer, ...ticket }) => ({
      ...ticket,
      messageCount: _count.messages,
      ...(staff ? { customer } : {}),
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
    statusCounts,
  };
}

async function findVisibleTicket(viewer: Viewer, id: string) {
  const ticket = await prisma.ticket.findFirst({
    where: { id, ...(isStaff(viewer) ? {} : { customerId: viewer.id }) },
    select: { id: true, status: true, assignedToId: true, customerId: true },
  });
  if (!ticket) throw ticketNotFound();
  return ticket;
}

export async function getTicket(viewer: Viewer, id: string) {
  await findVisibleTicket(viewer, id);
  const staff = isStaff(viewer);

  const ticket = await prisma.ticket.findUniqueOrThrow({
    where: { id },
    select: {
      id: true,
      number: true,
      subject: true,
      reason: true,
      priority: true,
      status: true,
      transcript: true,
      context: staff,
      createdAt: true,
      updatedAt: true,
      resolvedAt: true,
      customer: { select: { id: true, name: true, email: staff } },
      assignedTo: person,
      messages: {
        orderBy: { createdAt: 'asc' },
        select: { id: true, body: true, authorRole: true, createdAt: true, author: person },
      },
    },
  });

  return {
    ...ticket,
    // Customers see "Support team" rather than individual staff names.
    messages: ticket.messages.map((message) => ({
      ...message,
      author:
        staff || message.authorRole === 'CUSTOMER'
          ? message.author
          : { id: null, name: 'Support team' },
    })),
  };
}

export async function addTicketMessage(viewer: Viewer, id: string, body: string) {
  const ticket = await findVisibleTicket(viewer, id);
  const staff = isStaff(viewer);

  // A staff reply moves the ticket into progress and claims it if unassigned;
  // a customer reply on a resolved ticket reopens it.
  const statusChange: Prisma.TicketUpdateInput = staff
    ? {
        ...(ticket.status === 'OPEN' ? { status: 'IN_PROGRESS' } : {}),
        ...(ticket.assignedToId ? {} : { assignedTo: { connect: { id: viewer.id } } }),
      }
    : ticket.status === 'RESOLVED'
      ? { status: 'OPEN', resolvedAt: null }
      : {};

  const [message] = await prisma.$transaction([
    prisma.ticketMessage.create({
      data: { ticketId: id, authorId: viewer.id, authorRole: viewer.role, body },
      select: { id: true, body: true, authorRole: true, createdAt: true, author: person },
    }),
    prisma.ticket.update({ where: { id }, data: { ...statusChange, updatedAt: new Date() } }),
  ]);

  return message;
}

export interface UpdateTicketInput {
  status?: TicketStatus;
  priority?: TicketPriority;
  /** A staff user's id, or null to unassign. */
  assignedToId?: string | null;
}

export async function updateTicket(viewer: Viewer, id: string, input: UpdateTicketInput) {
  if (!isStaff(viewer)) throw ticketNotFound();
  const current = await findVisibleTicket(viewer, id);

  if (input.assignedToId) {
    const assignee = await prisma.user.findUnique({
      where: { id: input.assignedToId },
      select: { role: true },
    });
    if (!assignee || assignee.role === 'CUSTOMER') {
      throw validationFailed([
        { path: 'assignedToId', message: 'Tickets can only be assigned to staff members.' },
      ]);
    }
  }

  return prisma.ticket.update({
    where: { id },
    data: {
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.assignedToId !== undefined ? { assignedToId: input.assignedToId } : {}),
      ...(input.status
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
    select: {
      id: true,
      number: true,
      status: true,
      priority: true,
      resolvedAt: true,
      assignedTo: person,
    },
  });
}

/** Current status, or null when the ticket does not exist. */
export async function getTicketStatus(id: string): Promise<TicketStatus | null> {
  const ticket = await prisma.ticket.findUnique({ where: { id }, select: { status: true } });
  return ticket?.status ?? null;
}

/** Staff members a ticket can be assigned to. */
export function listStaff() {
  return prisma.user.findMany({
    where: { role: { in: ['ADMIN', 'SUPPORT_AGENT'] } },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, role: true },
  });
}
