import { ChevronLeft, ChevronRight, LifeBuoy, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { Alert, EmptyState } from '../components/Feedback';
import { PageHeader } from '../components/PageHeader';
import {
  ESCALATION_REASON_LABEL,
  PriorityTag,
  TICKET_STATUS_LABEL,
  TicketStatusBadge,
} from '../components/TicketBadges';
import { ApiError, api } from '../lib/api';
import { formatCount, formatDateTime } from '../lib/format';
import type { TicketList, TicketStatus } from '../types/api';

type Filter = TicketStatus | 'ALL' | 'MINE' | 'UNASSIGNED';

export function TicketsPage() {
  const { hasRole } = useAuth();
  const isStaff = hasRole('ADMIN', 'SUPPORT_AGENT');

  // Staff land on the work queue (waiting for support); customers see everything.
  const [filter, setFilter] = useState<Filter>(isStaff ? 'OPEN' : 'ALL');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TicketList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setData(
        await api.listTickets({
          status: filter === 'OPEN' || filter === 'IN_PROGRESS' || filter === 'RESOLVED' ? filter : undefined,
          assigned: filter === 'MINE' ? 'me' : filter === 'UNASSIGNED' ? 'none' : undefined,
          page,
        }),
      );
    } catch (error) {
      setLoadError(error instanceof ApiError ? error.message : 'Could not load requests.');
    }
  }, [filter, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = data?.statusCounts;
  const filters: Array<{ value: Filter; label: string }> = isStaff
    ? [
        { value: 'OPEN', label: TICKET_STATUS_LABEL.OPEN },
        { value: 'IN_PROGRESS', label: TICKET_STATUS_LABEL.IN_PROGRESS },
        { value: 'MINE', label: 'Assigned to me' },
        { value: 'UNASSIGNED', label: 'Unassigned' },
        { value: 'RESOLVED', label: TICKET_STATUS_LABEL.RESOLVED },
        { value: 'ALL', label: 'All' },
      ]
    : [
        { value: 'ALL', label: 'All' },
        { value: 'OPEN', label: 'Waiting' },
        { value: 'IN_PROGRESS', label: TICKET_STATUS_LABEL.IN_PROGRESS },
        { value: 'RESOLVED', label: TICKET_STATUS_LABEL.RESOLVED },
      ];
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="page">
      <PageHeader
        title={isStaff ? 'Support tickets' : 'My requests'}
        description={
          isStaff
            ? 'Conversations the assistant handed to a person. Most urgent and longest waiting first.'
            : 'Conversations you handed to our support team. Replies from the team appear here.'
        }
        actions={
          <button type="button" className="button button-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Refresh
          </button>
        }
      />

      <div className="stat-strip">
        {(['OPEN', 'IN_PROGRESS', 'RESOLVED'] as const).map((status) => (
          <div key={status}>
            <span>{TICKET_STATUS_LABEL[status]}</span>
            <strong>{counts ? formatCount(counts[status]) : '—'}</strong>
          </div>
        ))}
      </div>

      <section className="card card-flush">
        <div className="users-toolbar padded">
          <div className="segmented" role="tablist" aria-label="Filter requests">
            {filters.map((item) => (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={filter === item.value}
                className={filter === item.value ? 'is-active' : ''}
                onClick={() => {
                  setFilter(item.value);
                  setPage(1);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {loadError ? (
          <div className="padded">
            <Alert tone="error">{loadError}</Alert>
          </div>
        ) : null}

        {data === null && !loadError ? (
          <div className="skeleton-list padded" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        ) : null}

        {data && data.tickets.length === 0 ? (
          <EmptyState
            icon={LifeBuoy}
            title={isStaff ? 'Nothing here' : 'No requests yet'}
            action={
              isStaff ? undefined : (
                <Link to="/assistant" className="button button-secondary">
                  Open the assistant
                </Link>
              )
            }
          >
            {isStaff
              ? 'No tickets match this filter.'
              : 'If the assistant can’t help, choose “Talk to a person” in the chat and your conversation will appear here.'}
          </EmptyState>
        ) : null}

        {data && data.tickets.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Request</th>
                  {isStaff ? <th className="hide-sm">Customer</th> : null}
                  <th>Status</th>
                  {isStaff ? <th className="hide-sm">Assigned</th> : null}
                  <th className="hide-sm">Last update</th>
                </tr>
              </thead>
              <tbody>
                {data.tickets.map((ticket) => (
                  <tr key={ticket.id}>
                    <td>
                      <Link to={`/tickets/${ticket.id}`} className="ticket-cell">
                        <span className="doc-title">
                          <span className="ticket-number">#{ticket.number}</span> {ticket.subject}
                        </span>
                        <span className="doc-meta">
                          <PriorityTag priority={ticket.priority} /> {ESCALATION_REASON_LABEL[ticket.reason]}
                          {ticket.messageCount > 0
                            ? ` · ${ticket.messageCount} message${ticket.messageCount === 1 ? '' : 's'}`
                            : ''}
                        </span>
                      </Link>
                    </td>
                    {isStaff ? <td className="hide-sm">{ticket.customer?.name ?? '—'}</td> : null}
                    <td>
                      <TicketStatusBadge status={ticket.status} />
                    </td>
                    {isStaff ? <td className="hide-sm">{ticket.assignedTo?.name ?? 'Unassigned'}</td> : null}
                    <td className="hide-sm">{formatDateTime(ticket.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {data && totalPages > 1 ? (
          <div className="pager padded">
            <span className="muted small">
              Page {data.page} of {totalPages} · {formatCount(data.total)} requests
            </span>
            <span className="pager-buttons">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setPage((p) => p - 1)}
                disabled={page <= 1}
                aria-label="Previous page"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setPage((p) => p + 1)}
                disabled={page >= totalPages}
                aria-label="Next page"
              >
                <ChevronRight size={16} />
              </button>
            </span>
          </div>
        ) : null}
      </section>
    </div>
  );
}
