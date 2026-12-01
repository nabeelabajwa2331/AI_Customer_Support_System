// Cookie consent. Essential storage (sign-in session, theme, chat in this tab)
// is always used; "optional" covers remembering campaign (utm_*) parameters.
export type ConsentChoice = 'all' | 'essential';

const KEY = 'support.consent';
const OPEN_EVENT = 'support:open-cookie-settings';
const CHANGE_EVENT = 'support:consent-changed';

export function getConsent(): ConsentChoice | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'all' || value === 'essential' ? value : null;
  } catch {
    return null;
  }
}

export function setConsent(choice: ConsentChoice): void {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // Storage unavailable: the banner shows again next visit.
  }
  window.dispatchEvent(new CustomEvent<ConsentChoice>(CHANGE_EVENT, { detail: choice }));
}

export function openCookieSettings(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

export function onOpenCookieSettings(handler: () => void): () => void {
  window.addEventListener(OPEN_EVENT, handler);
  return () => window.removeEventListener(OPEN_EVENT, handler);
}

export function onConsentChange(handler: (choice: ConsentChoice) => void): () => void {
  const listener = (event: Event) => handler((event as CustomEvent<ConsentChoice>).detail);
  window.addEventListener(CHANGE_EVENT, listener);
  return () => window.removeEventListener(CHANGE_EVENT, listener);
}
