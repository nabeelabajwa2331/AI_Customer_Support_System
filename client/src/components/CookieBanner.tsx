import { Cookie } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { getConsent, onOpenCookieSettings, setConsent } from '../lib/consent';
import type { ConsentChoice } from '../lib/consent';

// Both choices are equally easy: same size, same style, no pre-selection.
export function CookieBanner() {
  const [open, setOpen] = useState(() => getConsent() === null);
  const [current, setCurrent] = useState(getConsent);

  useEffect(
    () =>
      onOpenCookieSettings(() => {
        setCurrent(getConsent());
        setOpen(true);
      }),
    [],
  );

  if (!open) return null;

  function choose(choice: ConsentChoice) {
    setConsent(choice);
    setCurrent(choice);
    setOpen(false);
  }

  return (
    <section className="cookie-banner" role="region" aria-label="Cookie preferences">
      <Cookie size={20} aria-hidden="true" className="cookie-banner-icon" />
      <div className="cookie-banner-text">
        <strong>Cookies and storage</strong>
        <p>
          We use essential browser storage to keep you signed in and remember your theme. With your permission we also
          remember which campaign link brought you here (utm_ parameters), only to see which links work. No advertising
          or tracking cookies.{' '}
          <Link to="/cookies">Cookie Policy</Link>
        </p>
        {current ? (
          <p className="cookie-banner-current">
            Current choice: {current === 'all' ? 'essential and optional' : 'essential only'}.
          </p>
        ) : null}
      </div>
      <div className="cookie-banner-actions">
        <button type="button" className="button button-secondary" onClick={() => choose('essential')}>
          Essential only
        </button>
        <button type="button" className="button button-secondary" onClick={() => choose('all')}>
          Allow optional
        </button>
      </div>
    </section>
  );
}
