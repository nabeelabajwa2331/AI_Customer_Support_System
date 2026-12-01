import { Link } from 'react-router-dom';

import { openCookieSettings } from '../lib/consent';

export function PublicFooterLinks() {
  return (
    <nav className="public-footer-links" aria-label="Legal and contact">
      <Link to="/contact">Contact</Link>
      <Link to="/privacy">Privacy Policy</Link>
      <Link to="/terms">Terms of Service</Link>
      <Link to="/refunds">Refund Policy</Link>
      <Link to="/cookies">Cookie Policy</Link>
      <button type="button" className="link-button" onClick={openCookieSettings}>
        Cookie settings
      </button>
    </nav>
  );
}

export function Copyright() {
  return <span className="public-copyright">© {new Date().getFullYear()} Support Desk</span>;
}
