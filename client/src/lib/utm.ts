// Campaign attribution. utm_* parameters are held for this tab only until the
// visitor allows optional cookies; then the first campaign is kept for 30 days
// and sent once with sign-up. Declining discards them.
import { getConsent, onConsentChange } from './consent';

export interface Utm {
  source?: string;
  medium?: string;
  campaign?: string;
  term?: string;
  content?: string;
}

const PENDING_KEY = 'support.utm.pending';
const STORED_KEY = 'support.utm';
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const FIELDS = ['source', 'medium', 'campaign', 'term', 'content'] as const;

function read(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function write(storage: Storage, key: string, value: string | null): void {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // Storage unavailable: attribution is simply lost.
  }
}

export function parseUtm(search: string): Utm | null {
  const params = new URLSearchParams(search);
  const utm: Utm = {};
  for (const field of FIELDS) {
    const value = params.get(`utm_${field}`)?.trim().slice(0, 100);
    if (value) utm[field] = value;
  }
  return Object.keys(utm).length > 0 ? utm : null;
}

function keep(utm: Utm): void {
  // First touch wins: an existing, unexpired campaign is not overwritten.
  const existing = read(localStorage, STORED_KEY);
  if (existing) {
    try {
      if (Date.now() < (JSON.parse(existing) as { expires: number }).expires) return;
    } catch {
      // Corrupt value: replace it.
    }
  }
  write(localStorage, STORED_KEY, JSON.stringify({ utm, expires: Date.now() + TTL_MS }));
}

function applyConsent(): void {
  const pending = read(sessionStorage, PENDING_KEY);
  const consent = getConsent();
  if (consent === 'essential') {
    write(sessionStorage, PENDING_KEY, null);
    write(localStorage, STORED_KEY, null);
  } else if (consent === 'all' && pending) {
    keep(JSON.parse(pending) as Utm);
    write(sessionStorage, PENDING_KEY, null);
  }
}

/** Call once on start-up. */
export function captureUtm(search: string = window.location.search): () => void {
  const utm = parseUtm(search);
  if (utm && getConsent() !== 'essential') {
    write(sessionStorage, PENDING_KEY, JSON.stringify(utm));
  }
  applyConsent();
  return onConsentChange(applyConsent);
}

/** The stored campaign, only with consent. */
export function utmForSignup(): Utm | undefined {
  if (getConsent() !== 'all') return undefined;
  const stored = read(localStorage, STORED_KEY);
  if (!stored) return undefined;
  try {
    const { utm, expires } = JSON.parse(stored) as { utm: Utm; expires: number };
    return Date.now() < expires ? utm : undefined;
  } catch {
    return undefined;
  }
}
