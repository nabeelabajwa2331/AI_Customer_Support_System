import type { EscalationReason, TicketPriority, TicketStatus } from '../types/api';

export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  OPEN: 'Waiting for support',
  IN_PROGRESS: 'In progress',
  RESOLVED: 'Resolved',
};

export const TICKET_PRIORITY_LABEL: Record<TicketPriority, string> = {
  NORMAL: 'Normal',
  HIGH: 'High',
  URGENT: 'Urgent',
};

export const ESCALATION_REASON_LABEL: Record<EscalationReason, string> = {
  CUSTOMER_REQUEST: 'Asked for a person',
  UNRESOLVED: 'Assistant could not help',
  SECURITY: 'Security',
  SAFETY: 'Safety',
  PAYMENT_DISPUTE: 'Payment dispute',
  LEGAL: 'Legal',
};

export function TicketStatusBadge({ status }: { status: TicketStatus }) {
  return <span className={`badge badge-ticket-${status.toLowerCase()}`}>{TICKET_STATUS_LABEL[status]}</span>;
}

export function PriorityTag({ priority }: { priority: TicketPriority }) {
  if (priority === 'NORMAL') return null;
  return <span className={`tag tag-priority-${priority.toLowerCase()}`}>{TICKET_PRIORITY_LABEL[priority]}</span>;
}
