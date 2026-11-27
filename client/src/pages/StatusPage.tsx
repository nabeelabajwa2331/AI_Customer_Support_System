import { Activity, CheckCircle2, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';

import { Alert, EmptyState } from '../components/Feedback';
import { PageHeader } from '../components/PageHeader';
import { Spinner } from '../components/Spinner';
import { useToast } from '../components/Toast';
import { ApiError, api } from '../lib/api';
import { formatDate } from '../lib/format';
import type { IncidentImpact, IncidentStatus, ServiceIncident } from '../types/api';

export const IMPACT_LABEL: Record<IncidentImpact, string> = {
  DEGRADED: 'Degraded',
  PARTIAL_OUTAGE: 'Partial outage',
  MAJOR_OUTAGE: 'Major outage',
};

export const INCIDENT_STATUS_LABEL: Record<IncidentStatus, string> = {
  INVESTIGATING: 'Investigating',
  IDENTIFIED: 'Identified',
  MONITORING: 'Monitoring',
  RESOLVED: 'Resolved',
};

const IMPACT_TAG: Record<IncidentImpact, string> = {
  DEGRADED: 'tag',
  PARTIAL_OUTAGE: 'tag tag-priority-high',
  MAJOR_OUTAGE: 'tag tag-priority-urgent',
};

const STATUS_BADGE: Record<IncidentStatus, string> = {
  INVESTIGATING: 'badge badge-ticket-open',
  IDENTIFIED: 'badge badge-ticket-open',
  MONITORING: 'badge badge-ticket-in_progress',
  RESOLVED: 'badge badge-ticket-resolved',
};

const STATUS_FLOW: IncidentStatus[] = ['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED'];

const EMPTY_FORM = { title: '', message: '', component: '', impact: 'DEGRADED' as IncidentImpact };

function NewIncidentForm({ onCreated }: { onCreated: () => Promise<void> }) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const valid = form.title.trim().length >= 3 && form.message.trim().length >= 3;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    setSaving(true);
    setError(null);
    try {
      await api.createIncident({
        title: form.title.trim(),
        message: form.message.trim(),
        impact: form.impact,
        ...(form.component.trim() ? { component: form.component.trim() } : {}),
      });
      toast.success('Problem recorded', 'The assistant will mention it to customers who report it.');
      setForm(EMPTY_FORM);
      await onCreated();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not record the problem.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card form-card" onSubmit={handleSubmit}>
      <div className="form-card-head">
        <h2>Report a known problem</h2>
        <p className="muted">
          When a customer describes an error or outage, the assistant checks this list and shares the notice
          instead of guessing.
        </p>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="form-grid">
        <label className="field">
          <span>Title</span>
          <input
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            maxLength={200}
            placeholder="e.g. Card payments failing at checkout"
          />
        </label>
        <label className="field">
          <span>Affected area (optional)</span>
          <input
            value={form.component}
            onChange={(e) => setForm({ ...form, component: e.target.value })}
            maxLength={80}
            placeholder="e.g. Checkout"
          />
        </label>
      </div>

      <label className="field">
        <span>Notice for customers</span>
        <textarea
          value={form.message}
          onChange={(e) => setForm({ ...form, message: e.target.value })}
          maxLength={2000}
          rows={3}
          placeholder="What customers should know, and any workaround. The assistant may repeat this."
        />
      </label>

      <label className="field">
        <span>Impact</span>
        <select
          className="select"
          value={form.impact}
          onChange={(e) => setForm({ ...form, impact: e.target.value as IncidentImpact })}
        >
          {(Object.keys(IMPACT_LABEL) as IncidentImpact[]).map((impact) => (
            <option key={impact} value={impact}>
              {IMPACT_LABEL[impact]}
            </option>
          ))}
        </select>
      </label>

      <div className="form-actions">
        <button type="submit" className="button button-primary" disabled={!valid || saving}>
          {saving ? <Spinner size="sm" /> : <Plus size={15} aria-hidden="true" />} Record problem
        </button>
      </div>
    </form>
  );
}

export function StatusPage() {
  const toast = useToast();
  const [incidents, setIncidents] = useState<ServiceIncident[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setIncidents(await api.listIncidents(true));
    } catch (error) {
      setLoadError(error instanceof ApiError ? error.message : 'Could not load service status.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function changeStatus(incident: ServiceIncident, status: IncidentStatus) {
    setUpdating(incident.id);
    try {
      await api.updateIncident(incident.id, { status });
      if (status === 'RESOLVED') toast.success('Marked as resolved', `“${incident.title}” is no longer shown to customers.`);
      await load();
    } catch (error) {
      toast.error('Update failed', error instanceof ApiError ? error.message : undefined);
    } finally {
      setUpdating(null);
    }
  }

  const active = incidents?.filter((i) => i.status !== 'RESOLVED') ?? [];
  const resolved = incidents?.filter((i) => i.status === 'RESOLVED') ?? [];

  function renderRow(incident: ServiceIncident) {
    return (
      <tr key={incident.id}>
        <td>
          <span className="ticket-cell">
            <strong>{incident.title}</strong>
            <span className="muted small">{incident.message}</span>
            {incident.component ? <span className="muted small">Area: {incident.component}</span> : null}
          </span>
        </td>
        <td>
          <span className={IMPACT_TAG[incident.impact]}>{IMPACT_LABEL[incident.impact]}</span>
        </td>
        <td>
          {incident.status === 'RESOLVED' ? (
            <span className={STATUS_BADGE.RESOLVED}>Resolved</span>
          ) : (
            <select
              className="select"
              value={incident.status}
              disabled={updating === incident.id}
              onChange={(e) => void changeStatus(incident, e.target.value as IncidentStatus)}
              aria-label={`Status of ${incident.title}`}
            >
              {STATUS_FLOW.map((status) => (
                <option key={status} value={status}>
                  {INCIDENT_STATUS_LABEL[status]}
                </option>
              ))}
            </select>
          )}
        </td>
        <td className="hide-sm">
          {formatDate(incident.startedAt)}
          {incident.resolvedAt ? <span className="muted small"> → {formatDate(incident.resolvedAt)}</span> : null}
        </td>
        <td className="row-actions">
          {incident.status === 'RESOLVED' ? (
            <button
              type="button"
              className="button button-ghost"
              disabled={updating === incident.id}
              onClick={() => void changeStatus(incident, 'MONITORING')}
            >
              Reopen
            </button>
          ) : (
            <button
              type="button"
              className="button button-secondary"
              disabled={updating === incident.id}
              onClick={() => void changeStatus(incident, 'RESOLVED')}
            >
              {updating === incident.id ? <Spinner size="sm" /> : <CheckCircle2 size={15} aria-hidden="true" />}{' '}
              Resolve
            </button>
          )}
        </td>
      </tr>
    );
  }

  function renderTable(rows: ServiceIncident[]) {
    return (
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Problem</th>
              <th>Impact</th>
              <th>Status</th>
              <th className="hide-sm">Started</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>{rows.map(renderRow)}</tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        title="Service status"
        description="Known problems with the service. The assistant checks these when customers report errors."
        actions={
          <button type="button" className="button button-secondary" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Refresh
          </button>
        }
      />

      <NewIncidentForm onCreated={load} />

      <section className="card card-flush">
        <div className="card-header padded">
          <div>
            <h2>Active problems</h2>
            <p className="muted">Shown to customers and used by the assistant until resolved.</p>
          </div>
        </div>
        {loadError ? (
          <div className="padded">
            <Alert tone="error">{loadError}</Alert>
          </div>
        ) : null}
        {incidents === null && !loadError ? (
          <div className="skeleton-list padded" aria-hidden="true">
            <span />
            <span />
          </div>
        ) : null}
        {incidents && active.length === 0 ? (
          <EmptyState icon={Activity} title="No known problems">
            Everything is reported as working normally.
          </EmptyState>
        ) : null}
        {active.length > 0 ? renderTable(active) : null}
      </section>

      {resolved.length > 0 ? (
        <section className="card card-flush">
          <div className="card-header padded">
            <div>
              <h2>Recently resolved</h2>
              <p className="muted">No longer shown to customers.</p>
            </div>
          </div>
          {renderTable(resolved)}
        </section>
      ) : null}
    </div>
  );
}
