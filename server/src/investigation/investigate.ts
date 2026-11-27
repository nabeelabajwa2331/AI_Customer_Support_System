// Runs an investigation plan against the customer's own records and turns the
// results into (a) plain-text evidence for the model and (b) a list of
// customer-facing findings describing what was checked.
import type { OrderStatus, RefundStatus } from '@prisma/client';

import { daysAgo } from '../ai/duration-check.js';
import type { ElapsedDays } from '../ai/duration-check.js';
import { findOwnOrder, getOwnAccountSummary, listOwnRecentOrders } from './account.tools.js';
import type { AccountSummary, OrderRecord, RefundRecord } from './account.tools.js';
import { isEmptyPlan, planInvestigation } from './planner.js';
import type { InvestigationPlan } from './planner.js';
import { listActiveIncidents } from './status.tools.js';
import type { IncidentRecord } from './status.tools.js';

export type InvestigationStep =
  'order_lookup' | 'recent_orders' | 'account_summary' | 'service_status';

export interface InvestigationFinding {
  step: InvestigationStep;
  status: 'found' | 'not_found' | 'unavailable';
  /** Short customer-facing description, e.g. "Checked order ORD-10234". */
  label: string;
}

export interface Investigation {
  findings: InvestigationFinding[];
  /** Body of the ACCOUNT INFORMATION section; null when no records were checked. */
  evidence: string | null;
  /** Body of the SERVICE STATUS section; null when service status was not checked. */
  statusEvidence?: string | null;
  /** Elapsed days from the records, for code-computed policy-window checks. */
  elapsed: ElapsedDays[];
}

export const EMPTY_INVESTIGATION: Investigation = Object.freeze({
  findings: [],
  evidence: null,
  statusEvidence: null,
  elapsed: [],
}) as Investigation;

const IMPACT_TEXT: Record<IncidentRecord['impact'], string> = {
  DEGRADED: 'Degraded performance',
  PARTIAL_OUTAGE: 'Partial outage',
  MAJOR_OUTAGE: 'Major outage',
};

const INCIDENT_STATUS_TEXT: Record<IncidentRecord['status'], string> = {
  INVESTIGATING: 'Investigating the cause',
  IDENTIFIED: 'Cause identified, fix in progress',
  MONITORING: 'Fix applied, being monitored',
  RESOLVED: 'Resolved',
};

const DAY_MS = 24 * 60 * 60 * 1000;

const ORDER_STATUS_TEXT: Record<OrderStatus, string> = {
  PENDING: 'Pending (payment not completed)',
  PAID: 'Paid, not shipped yet',
  SHIPPED: 'Shipped, not delivered yet',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

const REFUND_STATUS_TEXT: Record<RefundStatus, string> = {
  REQUESTED: 'Requested, waiting for a decision',
  APPROVED: 'Approved, payment not sent yet',
  REJECTED: 'Rejected',
  PAID: 'Paid to the customer',
};

const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

function elapsedDays(date: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - date.getTime()) / DAY_MS));
}

function money(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

function when(date: Date, now: Date): string {
  return `${dateFormat.format(date)} (${daysAgo(elapsedDays(date, now))})`;
}

function describeRefund(refund: RefundRecord, currency: string, now: Date): string {
  const parts = [
    `${money(refund.amountCents, currency)} requested ${when(refund.requestedAt, now)}`,
    `status: ${REFUND_STATUS_TEXT[refund.status]}`,
  ];
  if (refund.decidedAt) parts.push(`decided ${when(refund.decidedAt, now)}`);
  if (refund.paidAt) parts.push(`paid ${when(refund.paidAt, now)}`);
  if (refund.decisionNote) parts.push(`note: ${refund.decisionNote}`);
  return parts.join('; ');
}

function describeOrder(order: OrderRecord, now: Date): string {
  const lines = [
    `Order ${order.orderNumber}`,
    `- Status: ${ORDER_STATUS_TEXT[order.status]}`,
    `- Placed: ${when(order.placedAt, now)}`,
  ];
  if (order.shippedAt) lines.push(`- Shipped: ${when(order.shippedAt, now)}`);
  if (order.deliveredAt) lines.push(`- Delivered: ${when(order.deliveredAt, now)}`);
  if (order.cancelledAt) lines.push(`- Cancelled: ${when(order.cancelledAt, now)}`);
  if (order.trackingNumber) lines.push(`- Tracking number: ${order.trackingNumber}`);
  if (order.items.length > 0) {
    const items = order.items
      .map(
        (item) =>
          `${item.quantity} x ${item.name} (${money(item.unitPriceCents, order.currency)} each)`,
      )
      .join(', ');
    lines.push(`- Items: ${items}`);
  }
  lines.push(`- Total: ${money(order.totalCents, order.currency)}`);
  lines.push(
    order.refunds.length === 0
      ? '- Refunds: none requested'
      : `- Refunds: ${order.refunds.map((r) => describeRefund(r, order.currency, now)).join(' | ')}`,
  );
  return lines.join('\n');
}

function orderElapsed(order: OrderRecord, now: Date): ElapsedDays[] {
  if (order.status === 'CANCELLED') return [];
  const facts: ElapsedDays[] = [
    { label: `Order ${order.orderNumber} was placed`, days: elapsedDays(order.placedAt, now) },
  ];
  if (order.deliveredAt) {
    facts.push({
      label: `Order ${order.orderNumber} was delivered`,
      days: elapsedDays(order.deliveredAt, now),
    });
  }
  return facts;
}

function describeAccount(account: AccountSummary, now: Date): string {
  return [
    'Account',
    `- Name: ${account.name}`,
    `- Email: ${account.email}`,
    `- Member since: ${when(account.memberSince, now)}`,
    `- Number of orders: ${account.orderCount}`,
  ].join('\n');
}

function describeIncident(incident: IncidentRecord, now: Date): string {
  const lines = [
    `Known problem: ${incident.title}`,
    `- Impact: ${IMPACT_TEXT[incident.impact]}`,
    `- Status: ${INCIDENT_STATUS_TEXT[incident.status]}`,
    `- Started: ${when(incident.startedAt, now)}`,
  ];
  if (incident.component) lines.push(`- Affected area: ${incident.component}`);
  lines.push(`- Notice for customers: ${incident.message}`);
  return lines.join('\n');
}

const UNAVAILABLE_NOTE =
  'The account system could not be reached for this part, so these details are unknown. Do not guess them.';

function logFailure(step: InvestigationStep, error: unknown): void {
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? ` (${error.code})`
      : '';
  console.error(`[investigation] ${step} failed${code}.`);
}

/**
 * Investigates the authenticated customer's own records for a question. Never
 * throws: a failed lookup is reported as "unavailable" so the answer states
 * the gap instead of the model guessing (or claiming there are no orders).
 */
export async function investigateAccount(
  userId: string,
  question: string,
  now: Date = new Date(),
  plan: InvestigationPlan = planInvestigation(question),
): Promise<Investigation> {
  if (isEmptyPlan(plan)) return EMPTY_INVESTIGATION;

  const findings: InvestigationFinding[] = [];
  const sections: string[] = [];
  const elapsed: ElapsedDays[] = [];

  for (const orderNumber of plan.orderNumbers) {
    try {
      const order = await findOwnOrder(userId, orderNumber);
      if (order) {
        findings.push({
          step: 'order_lookup',
          status: 'found',
          label: `Checked order ${orderNumber}`,
        });
        sections.push(describeOrder(order, now));
        elapsed.push(...orderElapsed(order, now));
      } else {
        // Same wording whether the order does not exist or belongs to someone
        // else, so order numbers cannot be probed.
        findings.push({
          step: 'order_lookup',
          status: 'not_found',
          label: `Order ${orderNumber} not found on your account`,
        });
        sections.push(`Order ${orderNumber}\n- Not found on this customer's account.`);
      }
    } catch (error) {
      logFailure('order_lookup', error);
      findings.push({
        step: 'order_lookup',
        status: 'unavailable',
        label: `Couldn't check order ${orderNumber} right now`,
      });
      sections.push(`Order ${orderNumber}\n- ${UNAVAILABLE_NOTE}`);
    }
  }

  if (plan.recentOrders) {
    try {
      const orders = await listOwnRecentOrders(userId);
      findings.push({
        step: 'recent_orders',
        status: orders.length > 0 ? 'found' : 'not_found',
        label:
          orders.length === 0
            ? 'Checked your orders (none found)'
            : orders.length === 1
              ? 'Checked your most recent order'
              : `Checked your ${orders.length} most recent orders`,
      });
      if (orders.length === 0) {
        sections.push('Orders\n- This customer has no orders on their account.');
      } else {
        sections.push(
          `The customer's ${orders.length === 1 ? 'only recent order' : `${orders.length} most recent orders, newest first`}:`,
          ...orders.map((order) => describeOrder(order, now)),
        );
        for (const order of orders) elapsed.push(...orderElapsed(order, now));
      }
    } catch (error) {
      logFailure('recent_orders', error);
      findings.push({
        step: 'recent_orders',
        status: 'unavailable',
        label: "Couldn't check your orders right now",
      });
      sections.push(`Orders\n- ${UNAVAILABLE_NOTE}`);
    }
  }

  if (plan.account) {
    try {
      const account = await getOwnAccountSummary(userId);
      findings.push({
        step: 'account_summary',
        status: account ? 'found' : 'not_found',
        label: 'Checked your account details',
      });
      sections.push(account ? describeAccount(account, now) : 'Account\n- Not found.');
    } catch (error) {
      logFailure('account_summary', error);
      findings.push({
        step: 'account_summary',
        status: 'unavailable',
        label: "Couldn't check your account details right now",
      });
      sections.push(`Account\n- ${UNAVAILABLE_NOTE}`);
    }
  }

  let statusEvidence: string | null = null;
  if (plan.serviceStatus) {
    try {
      const incidents = await listActiveIncidents();
      findings.push({
        step: 'service_status',
        status: incidents.length > 0 ? 'found' : 'not_found',
        label:
          incidents.length === 0
            ? 'Checked service status (no known problems)'
            : `Checked service status (${incidents.length} known ${incidents.length === 1 ? 'problem' : 'problems'})`,
      });
      statusEvidence =
        incidents.length === 0
          ? 'No service problems are currently reported. This does not prove the service is working for this customer.'
          : incidents.map((incident) => describeIncident(incident, now)).join('\n\n');
    } catch (error) {
      logFailure('service_status', error);
      findings.push({
        step: 'service_status',
        status: 'unavailable',
        label: "Couldn't check service status right now",
      });
      statusEvidence =
        'The status system could not be reached, so it is unknown whether there is a known service problem. Do not guess.';
    }
  }

  return {
    findings,
    evidence:
      sections.length > 0
        ? [`Today's date: ${dateFormat.format(now)}.`, ...sections].join('\n\n')
        : null,
    statusEvidence,
    elapsed,
  };
}
