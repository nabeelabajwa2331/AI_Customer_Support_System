import { Check, Copy, KeyRound, Plug, Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';

import { ConfirmDialog } from '../components/ConfirmDialog';
import { Alert, EmptyState } from '../components/Feedback';
import { OrdersCsvImport } from '../components/OrdersCsvImport';
import { PageHeader } from '../components/PageHeader';
import { Spinner } from '../components/Spinner';
import { useToast } from '../components/Toast';
import { ApiError, api } from '../lib/api';
import { formatDate } from '../lib/format';
import type { ApiKeySummary } from '../types/api';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? `${window.location.origin}/api`).replace(/\/+$/, '');

const EXAMPLE = `curl -X POST ${API_BASE}/integrations/orders \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "orders": [{
      "orderNumber": "ORD-10234",
      "customerEmail": "customer@example.com",
      "status": "SHIPPED",
      "items": [{ "name": "Desk Lamp", "quantity": 1, "unitPriceCents": 4500 }],
      "totalCents": 4500,
      "currency": "PKR",
      "trackingNumber": "TRK-123",
      "placedAt": "2026-12-01T10:00:00Z",
      "shippedAt": "2026-12-02T09:00:00Z"
    }]
  }'`;

function CopyText({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {}
  }
  return (
    <button type="button" className="button button-secondary" onClick={() => void copy()} aria-label={label}>
      {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

export function IntegrationsPage() {
  const toast = useToast();
  const [keys, setKeys] = useState<ApiKeySummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [toRevoke, setToRevoke] = useState<ApiKeySummary | null>(null);
  const [revoking, setRevoking] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setKeys(await api.listApiKeys());
    } catch (error) {
      setLoadError(error instanceof ApiError ? error.message : 'Could not load API keys.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const created = await api.createApiKey(name.trim());
      setNewKey(created.key);
      setName('');
      await load();
    } catch (error) {
      toast.error('Could not create the key', error instanceof ApiError ? error.message : undefined);
    } finally {
      setCreating(false);
    }
  }

  async function confirmRevoke() {
    if (!toRevoke) return;
    setRevoking(true);
    try {
      await api.revokeApiKey(toRevoke.id);
      toast.success('Key revoked', `“${toRevoke.name}” can no longer send orders.`);
      setToRevoke(null);
      await load();
    } catch (error) {
      toast.error('Could not revoke the key', error instanceof ApiError ? error.message : undefined);
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="Integrations"
        description="Bring your store's orders in, by CSV upload or automatically, so the assistant can answer customers about them."
      />

      <form className="card form-card" onSubmit={create}>
        <div className="form-card-head">
          <h2>Create an API key</h2>
          <p className="muted">Give each system its own key, so one can be revoked without affecting the others.</p>
        </div>
        <div className="form-grid">
          <label className="field">
            <span>Key name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder="e.g. Main online store"
            />
          </label>
        </div>
        <div className="form-actions">
          <button type="submit" className="button button-primary" disabled={!name.trim() || creating}>
            {creating ? <Spinner size="sm" /> : <Plus size={15} aria-hidden="true" />} Create key
          </button>
        </div>

        {newKey ? (
          <div className="link-code">
            <Alert tone="success">
              Copy this key now and store it in your store's system. It will not be shown again.
            </Alert>
            <code className="link-code-value api-key-value">{newKey}</code>
            <div className="form-actions start">
              <CopyText text={newKey} label="Copy API key" />
              <button type="button" className="button button-ghost" onClick={() => setNewKey(null)}>
                I've saved it
              </button>
            </div>
          </div>
        ) : null}
      </form>

      <section className="card card-flush">
        <div className="card-header padded">
          <div>
            <h2>API keys</h2>
            <p className="muted">Revoke a key if it may have been shared or leaked.</p>
          </div>
        </div>
        {loadError ? (
          <div className="padded">
            <Alert tone="error">{loadError}</Alert>
          </div>
        ) : null}
        {keys === null && !loadError ? (
          <div className="skeleton-list padded" aria-hidden="true">
            <span />
            <span />
          </div>
        ) : null}
        {keys && keys.length === 0 ? (
          <EmptyState icon={KeyRound} title="No API keys yet">
            Create a key above to connect your store.
          </EmptyState>
        ) : null}
        {keys && keys.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Key</th>
                  <th className="hide-sm">Created</th>
                  <th className="hide-sm">Last used</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {keys.map((key) => (
                  <tr key={key.id}>
                    <td>
                      <span className="doc-title">{key.name}</span>
                      {key.revokedAt ? <span className="doc-meta">Revoked {formatDate(key.revokedAt)}</span> : null}
                    </td>
                    <td>
                      <code>{key.prefix}…</code>
                    </td>
                    <td className="hide-sm">{formatDate(key.createdAt)}</td>
                    <td className="hide-sm">{key.lastUsedAt ? formatDate(key.lastUsedAt) : 'Never'}</td>
                    <td className="row-actions">
                      {key.revokedAt ? null : (
                        <button type="button" className="button button-ghost" onClick={() => setToRevoke(key)}>
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <OrdersCsvImport />

      <section className="card form-card">
        <div className="form-card-head">
          <h2>
            <Plug size={16} aria-hidden="true" /> Sending orders automatically (for developers)
          </h2>
          <p className="muted">
            Your store's system sends each new order, and every change to it (shipped, delivered, refund decided),
            to this address. Sending the same order number again updates it. Up to 100 orders per request.
          </p>
        </div>
        <pre className="code-block">{EXAMPLE}</pre>
        <div className="form-actions start">
          <CopyText text={EXAMPLE} label="Copy example request" />
        </div>
        <ul className="muted small integration-notes">
          <li>
            <strong>status</strong>: PENDING, PAID, SHIPPED, DELIVERED or CANCELLED. Optional:{' '}
            <strong>deliveredAt</strong>, <strong>cancelledAt</strong>, and <strong>refunds</strong> (a list that
            replaces the order's refunds).
          </li>
          <li>
            Orders appear automatically for customers who signed in with Google (their email is confirmed). For other
            customers, the response includes a <strong>claimUrl</strong> for each new order: include it in your order
            confirmation, and the customer opens it while signed in to add the order to their account.
          </li>
          <li>Full details: docs/ORDERS_API.md in the project.</li>
        </ul>
      </section>

      {toRevoke ? (
        <ConfirmDialog
          title="Revoke this key?"
          confirmLabel={revoking ? 'Revoking' : 'Revoke key'}
          busy={revoking}
          onConfirm={() => void confirmRevoke()}
          onCancel={() => setToRevoke(null)}
        >
          <p>
            “{toRevoke.name}” stops working immediately. Any system using it can no longer send orders. This cannot be
            undone.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
