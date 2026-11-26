import { ArrowLeft, Bot, LifeBuoy, SendHorizontal, UserRound } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { Avatar } from '../components/Avatar';
import { Alert, EmptyState } from '../components/Feedback';
import {
  ESCALATION_REASON_LABEL,
  PriorityTag,
  TICKET_PRIORITY_LABEL,
  TICKET_STATUS_LABEL,
  TicketStatusBadge,
} from '../components/TicketBadges';
import { useToast } from '../components/Toast';
import { ApiError, api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import type { StaffMember, TicketDetail, TicketPriority, TicketStatus } from '../types/api';

const MAX_MESSAGE_LENGTH = 4_000;
const STATUSES: TicketStatus[] = ['OPEN', 'IN_PROGRESS', 'RESOLVED'];
const PRIORITIES: TicketPriority[] = ['NORMAL', 'HIGH', 'URGENT'];

function errorText(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

export function TicketDetailPage() {
  const { id = '' } = useParams();
  const { user, hasRole } = useAuth();
  const toast = useToast();
  const isStaff = hasRole('ADMIN', 'SUPPORT_AGENT');

  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [loadError, setLoadError] = useState<{ status: number; message: string } | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [updating, setUpdating] = useState(false);

  const load = useCallback(async () => {
    try {
      setTicket(await api.getTicket(id));
      setLoadError(null);
    } catch (error) {
      setLoadError({
        status: error instanceof ApiError ? error.status : 0,
        message: errorText(error, 'Could not load this request.'),
      });
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!isStaff) return;
    api.listStaff().then(setStaff).catch(() => setStaff([]));
  }, [isStaff]);

  async function sendReply(event: FormEvent) {
    event.preventDefault();
    const body = reply.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await api.replyToTicket(id, body);
      setReply('');
      await load();
    } catch (error) {
      toast.error('Message not sent', errorText(error, 'Please try again.'));
    } finally {
      setSending(false);
    }
  }

  async function update(patch: Parameters<typeof api.updateTicket>[1], done: string) {
    setUpdating(true);
    try {
      await api.updateTicket(id, patch);
      toast.success(done);
      await load();
    } catch (error) {
      toast.error('Not updated', errorText(error, 'Please try again.'));
    } finally {
      setUpdating(false);
    }
  }

  if (loadError) {
    return (
      <div className="page">
        {loadError.status === 404 ? (
          <EmptyState
            icon={LifeBuoy}
            title="Request not found"
            action={
              <Link to="/tickets" className="button button-secondary">
                Back to requests
              </Link>
            }
          >
            This request does not exist or you don't have access to it.
          </EmptyState>
        ) : (
          <Alert tone="error">{loadError.message}</Alert>
        )}
      </div>
    );
  }

  if (!ticket) {
    return (
      <div className="page">
        <div className="skeleton-list" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      </div>
    );
  }

  const backLabel = isStaff ? 'All tickets' : 'My requests';

  return (
    <div className="page">
      <Link to="/tickets" className="back-link">
        <ArrowLeft size={15} aria-hidden="true" /> {backLabel}
      </Link>

      <header className="page-header">
        <div>
          <h1>
            <span className="ticket-number">#{ticket.number}</span> {ticket.subject}
          </h1>
          <p className="ticket-meta">
            <TicketStatusBadge status={ticket.status} />
            <PriorityTag priority={ticket.priority} />
            <span>{ESCALATION_REASON_LABEL[ticket.reason]}</span>
            <span>Opened {formatDateTime(ticket.createdAt)}</span>
          </p>
        </div>
      </header>

      <div className="ticket-layout">
        <div className="ticket-main">
          <section className="card">
            <div className="card-header">
              <div>
                <h2>Conversation with the assistant</h2>
                <p className="muted">What was asked before this was handed to {isStaff ? 'support' : 'our team'}.</p>
              </div>
            </div>
            {ticket.transcript.length === 0 ? (
              <p className="muted">No assistant conversation was recorded.</p>
            ) : (
              <ol className="transcript">
                {ticket.transcript.map((turn, index) => (
                  <li key={`${turn.at}-${index}`}>
                    <div className="transcript-q">
                      <UserRound size={14} aria-hidden="true" />
                      <span>{turn.question}</span>
                    </div>
                    {turn.answer ? (
                      <div className="transcript-a">
                        <Bot size={14} aria-hidden="true" />
                        <span>{turn.answer}</span>
                      </div>
                    ) : null}
                    {isStaff && (turn.findings.length > 0 || turn.sources.length > 0) ? (
                      <div className="transcript-meta">
                        {turn.findings.map((f) => f.label).join(' · ')}
                        {turn.findings.length > 0 && turn.sources.length > 0 ? ' · ' : ''}
                        {turn.sources.length > 0 ? `Sources: ${turn.sources.join(', ')}` : ''}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="card">
            <div className="card-header">
              <div>
                <h2>Messages</h2>
                <p className="muted">
                  {isStaff
                    ? 'The customer sees these replies, signed as “Support team”.'
                    : 'Replies from our support team appear here.'}
                </p>
              </div>
            </div>

            {ticket.messages.length === 0 ? (
              <p className="muted">
                {isStaff ? 'No messages yet. Reply to let the customer know you are on it.' : 'No replies yet. We’ll answer here.'}
              </p>
            ) : (
              <ul className="ticket-thread">
                {ticket.messages.map((message) => {
                  const fromCustomer = message.authorRole === 'CUSTOMER';
                  const name = message.author?.name ?? (fromCustomer ? 'Customer' : 'Support team');
                  const mine = message.author?.id === user?.id;
                  return (
                    <li key={message.id} className={`ticket-message ${fromCustomer ? 'from-customer' : 'from-staff'}`}>
                      <Avatar name={name} size="sm" />
                      <div>
                        <div className="ticket-message-head">
                          <strong>{mine ? 'You' : name}</strong>
                          <time dateTime={message.createdAt}>{formatDateTime(message.createdAt)}</time>
                        </div>
                        <p>{message.body}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <form className="ticket-reply" onSubmit={(event) => void sendReply(event)}>
              <label htmlFor="ticket-reply" className="sr-only">
                Your message
              </label>
              <textarea
                id="ticket-reply"
                rows={3}
                maxLength={MAX_MESSAGE_LENGTH}
                placeholder={
                  ticket.status === 'RESOLVED' && !isStaff
                    ? 'Still need help? Writing here reopens the request.'
                    : isStaff
                      ? 'Reply to the customer...'
                      : 'Add a message for our team...'
                }
                value={reply}
                onChange={(event) => setReply(event.target.value)}
                disabled={sending}
              />
              <button type="submit" className="button button-primary" disabled={sending || !reply.trim()}>
                <SendHorizontal size={16} aria-hidden="true" /> Send
              </button>
            </form>
          </section>
        </div>

        {isStaff ? (
          <aside className="ticket-side">
            <section className="card">
              <h2>Manage</h2>
              <label className="field">
                <span>Status</span>
                <select
                  className="select"
                  value={ticket.status}
                  disabled={updating}
                  onChange={(event) =>
                    void update({ status: event.target.value as TicketStatus }, 'Status updated')
                  }
                >
                  {STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {TICKET_STATUS_LABEL[status]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Priority</span>
                <select
                  className="select"
                  value={ticket.priority}
                  disabled={updating}
                  onChange={(event) =>
                    void update({ priority: event.target.value as TicketPriority }, 'Priority updated')
                  }
                >
                  {PRIORITIES.map((priority) => (
                    <option key={priority} value={priority}>
                      {TICKET_PRIORITY_LABEL[priority]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Assigned to</span>
                <select
                  className="select"
                  value={ticket.assignedTo?.id ?? ''}
                  disabled={updating}
                  onChange={(event) =>
                    void update({ assignedToId: event.target.value || null }, 'Assignment updated')
                  }
                >
                  <option value="">Unassigned</option>
                  {staff.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.id === user?.id ? `${member.name} (you)` : member.name}
                    </option>
                  ))}
                </select>
              </label>
            </section>

            <section className="card">
              <h2>Customer</h2>
              <p>
                <strong>{ticket.customer.name}</strong>
                {ticket.customer.email ? (
                  <>
                    <br />
                    <span className="muted">{ticket.customer.email}</span>
                  </>
                ) : null}
              </p>
              {ticket.context ? (
                <>
                  <h3 className="ticket-side-heading">Why it was escalated</h3>
                  <p>{ticket.context.reasonText}</p>
                  <p className="muted small">
                    {ticket.context.trigger === 'automatic'
                      ? 'Escalated automatically by the assistant.'
                      : 'The customer chose “Talk to a person”.'}
                  </p>
                  <h3 className="ticket-side-heading">Customer records at escalation</h3>
                  {ticket.context.accountSnapshot ? (
                    <pre className="account-snapshot">{ticket.context.accountSnapshot}</pre>
                  ) : (
                    <p className="muted">No records were captured.</p>
                  )}
                </>
              ) : null}
            </section>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
