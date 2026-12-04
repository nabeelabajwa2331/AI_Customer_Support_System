import { Download, FileUp, Upload } from 'lucide-react';
import { useRef, useState } from 'react';

import { ApiError, api } from '../lib/api';
import type { OrderSyncResult } from '../types/api';
import { Alert } from './Feedback';
import { Spinner } from './Spinner';

const TEMPLATE = `order_number,customer_email,status,placed_at,total,currency,tracking_number,shipped_at,delivered_at,cancelled_at,item_name,quantity,unit_price,refund_status,refund_amount,refund_reason,refund_requested_at
ORD-20001,ayesha@example.com,SHIPPED,2026-12-01,6500.00,PKR,TRK-55120,2026-12-02,,,Desk Lamp,1,4500.00,,,,
ORD-20001,,,,,,,,,,USB Cable,2,1000.00,,,,
ORD-20002,bilal@example.com,DELIVERED,2026-11-20,3200.00,PKR,TRK-55001,2026-11-21,2026-11-24,,Wireless Mouse,1,3200.00,REQUESTED,3200.00,Stopped working after two days,2026-11-28
`;

const cell = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function resultsCsv(results: OrderSyncResult[]): string {
  const rows = results.map((r) => [r.orderNumber, r.status, r.linked ? 'yes' : 'no', r.claimUrl ?? ''].map(cell).join(','));
  return ['order_number,result,on_customer_account,claim_link', ...rows].join('\n') + '\n';
}

type RowProblem = { row: number; message: string };

export function OrdersCsvImport() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<OrderSyncResult[] | null>(null);
  const [error, setError] = useState<{ message: string; rows: RowProblem[] } | null>(null);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError(null);
    setResults(null);
    try {
      setResults(await api.importOrdersCsv(file));
      setFile(null);
      if (input.current) input.current.value = '';
    } catch (err) {
      const rows = err instanceof ApiError && Array.isArray(err.details) ? (err.details as RowProblem[]) : [];
      setError({ message: err instanceof ApiError ? err.message : 'The upload failed. Please try again.', rows });
    } finally {
      setBusy(false);
    }
  }

  const created = results?.filter((r) => r.status === 'created').length ?? 0;
  const withLinks = results?.filter((r) => r.claimUrl).length ?? 0;

  return (
    <section className="card form-card">
      <div className="form-card-head">
        <h2>
          <FileUp size={16} aria-hidden="true" /> Upload orders from a CSV file
        </h2>
        <p className="muted">
          For stores without a developer: export orders from your shop or a spreadsheet as CSV. One row per item; rows
          with the same order number make one order. Uploading an order number again updates it.
        </p>
      </div>

      <div className="form-actions start">
        <button type="button" className="button button-ghost" onClick={() => download('orders-template.csv', TEMPLATE)}>
          <Download size={15} aria-hidden="true" /> Download template
        </button>
      </div>

      <label className="field">
        <span>CSV file (up to 2 MB, 500 orders)</span>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setError(null);
          }}
        />
      </label>

      <div className="form-actions start">
        <button type="button" className="button button-primary" disabled={!file || busy} onClick={() => void upload()}>
          {busy ? <Spinner size="sm" /> : <Upload size={15} aria-hidden="true" />} {busy ? 'Uploading' : 'Upload orders'}
        </button>
      </div>

      {error ? (
        <Alert tone="error">
          {error.message}
          {error.rows.length > 0 ? (
            <ul className="integration-notes">
              {error.rows.map((problem, index) => (
                <li key={index}>
                  Row {problem.row}: {problem.message}
                </li>
              ))}
            </ul>
          ) : null}
        </Alert>
      ) : null}

      {results ? (
        <div className="link-code">
          <Alert tone="success">
            {results.length} order(s) saved: {created} new, {results.length - created} updated.
            {withLinks > 0
              ? ` ${withLinks} new order(s) are not on a customer account yet. Download the results and send each customer their claim link.`
              : ''}
          </Alert>
          <div className="form-actions start">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => download('orders-import-results.csv', resultsCsv(results))}
            >
              <Download size={15} aria-hidden="true" /> Download results with claim links
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
