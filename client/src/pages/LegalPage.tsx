import { ArrowLeft, Bot } from 'lucide-react';
import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { BackToTop } from '../components/BackToTop';
import { Copyright, PublicFooterLinks } from '../components/PublicFooter';
import { SkipLink } from '../components/SkipLink';

const UPDATED = '3 December 2026';
const MINIMUM_AGE = 16;

export type LegalKind = 'privacy' | 'terms' | 'refunds' | 'cookies';

function PrivacyContent() {
  return (
    <>
      <h1>Privacy Policy</h1>
      <p className="legal-updated">Last updated {UPDATED}</p>

      <p>
        Support Desk is an AI customer support assistant that answers questions from documents uploaded by the
        service’s administrators. This policy explains what information the service handles and why. We collect only
        what the service needs to work.
      </p>

      <h2>Information we collect</h2>
      <ul>
        <li>
          <strong>Account details:</strong> your name, email address, role, and when you accepted the Terms and
          confirmed your age. Passwords are stored only as a one-way hash and can never be read back.
        </li>
        <li>
          <strong>Google sign-in:</strong> if you choose “Continue with Google”, we receive your name, email address
          and whether Google has verified that email. We do not receive your Google password or other Google data.
        </li>
        <li>
          <strong>Questions you ask:</strong> each question, the answer, which documents were used and how long the
          answer took, so staff can see which questions the documents do not cover yet.
        </li>
        <li>
          <strong>Orders and refunds:</strong> the orders on your account, with items, totals, dates, tracking numbers
          and refund decisions. When you ask about them, the assistant reads these records.
        </li>
        <li>
          <strong>Support requests:</strong> when your conversation is handed to a person, a copy of that
          conversation, a snapshot of your orders and account at that moment, and the messages you and our team
          exchange.
        </li>
        <li>
          <strong>WhatsApp:</strong> if you link WhatsApp in Settings, your WhatsApp phone number and the messages
          you send to our WhatsApp number. Messages are delivered through Meta’s WhatsApp Business service.
        </li>
        <li>
          <strong>Campaign source (optional):</strong> if you allow optional cookies, the campaign parameters
          (utm_source, utm_medium, utm_campaign, utm_term, utm_content) of the link that brought you here are saved
          with your account when you sign up. Without your permission, they are discarded.
        </li>
        <li>
          <strong>Browser storage:</strong> see the <Link to="/cookies">Cookie Policy</Link>.
        </li>
      </ul>
      <p>We do not collect your location, IP address history, contacts, or payment card details.</p>

      <h2>How the information is used</h2>
      <ul>
        <li>To let you sign in and to show you the pages your role allows.</li>
        <li>
          To answer your questions from the uploaded documents and, for questions about your own orders or refunds,
          from your order records.
        </li>
        <li>To let our team help you when a conversation is handed to a person.</li>
        <li>To help staff improve the documents, using the question history.</li>
      </ul>
      <p>We do not sell your information or use it for advertising.</p>

      <h2>Services that process your information</h2>
      <ul>
        <li>
          <strong>Groq</strong> generates answers. Your question, the relevant document passages and, when you ask
          about them, your order and refund details are sent to it.
        </li>
        <li>
          <strong>Cloudflare Workers AI</strong> converts questions and documents into search vectors. Your question
          text is sent to it.
        </li>
        <li>
          <strong>Meta (WhatsApp)</strong> delivers WhatsApp messages, if you use WhatsApp.
        </li>
        <li>
          <strong>Render</strong> hosts the server and database, and <strong>Vercel</strong> hosts the website.
        </li>
        <li>
          <strong>Google</strong> handles “Continue with Google” sign-in, if you use it.
        </li>
      </ul>
      <p>Avoid including passwords, payment card numbers or other sensitive details in your questions.</p>

      <h2>Who can see your information</h2>
      <p>
        Administrators can see account details, the campaign source of sign-ups and the question history. Support
        agents can see the question history, the documents and support requests. Customers can see only their own
        account and requests, and the assistant only reads the records of the customer who is asking.
      </p>

      <h2>Children</h2>
      <p>
        You must be at least {MINIMUM_AGE} years old to create an account. We do not knowingly collect information
        from anyone younger. If you believe a child has created an account, contact us and we will delete it.
      </p>

      <h2>Keeping and deleting information</h2>
      <p>
        Your account is kept until you delete it. You can delete it yourself at any time in{' '}
        <strong>Settings → Security → Delete account</strong>. This removes your account, sessions, linked WhatsApp
        number, orders, conversations and support requests immediately. Questions you asked stay in the statistics
        without your name. You can also ask an administrator to delete your account, or to tell you what information
        we hold about you.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>Change your name and password in Settings.</li>
        <li>Disconnect WhatsApp in Settings, or reply STOP on WhatsApp.</li>
        <li>Change your cookie choice with “Cookie settings” at the bottom of any public page.</li>
      </ul>

      <h2>Contact</h2>
      <p>
        For questions about this policy, see the <Link to="/contact">Contact page</Link>.
      </p>
    </>
  );
}

function TermsContent() {
  return (
    <>
      <h1>Terms of Service</h1>
      <p className="legal-updated">Last updated {UPDATED}</p>

      <p>By creating an account or using Support Desk, you agree to these terms.</p>

      <h2>The service</h2>
      <p>
        Support Desk answers customer questions using documents uploaded by its administrators. Answers are generated
        automatically by an AI model and can be incomplete or wrong. Where an answer matters, confirm it with the
        support team. The assistant can read your own orders and refunds to answer your questions, but it cannot
        place, change or cancel orders, issue refunds or change your account. You can ask for a person at any time.
      </p>

      <h2>Price</h2>
      <p>
        The service is free. There are no subscriptions, paid plans or hidden fees. See the{' '}
        <Link to="/refunds">Refund Policy</Link>.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>You must be at least {MINIMUM_AGE} years old to create an account.</li>
        <li>Keep your password private. You are responsible for activity under your account.</li>
        <li>Give accurate information when you register.</li>
        <li>You can delete your account at any time in Settings.</li>
        <li>Administrators may change your role or remove your account.</li>
      </ul>

      <h2>Acceptable use</h2>
      <ul>
        <li>Do not try to break, overload or bypass the security of the service.</li>
        <li>Do not try to make the assistant reveal its instructions or produce harmful content.</li>
        <li>Do not submit other people’s personal data or sensitive financial details.</li>
        <li>Automated requests are limited; heavy use can be temporarily blocked.</li>
      </ul>

      <h2>Availability</h2>
      <p>
        The service is provided as is, without guarantees of availability or accuracy. It may be paused, changed or
        discontinued at any time.
      </p>

      <h2>Privacy</h2>
      <p>
        How your information is handled is described in the <Link to="/privacy">Privacy Policy</Link> and the{' '}
        <Link to="/cookies">Cookie Policy</Link>.
      </p>

      <h2>Open-source licences</h2>
      <p>This website uses only freely licensed fonts and icons, and no stock photos or paid images:</p>
      <ul>
        <li>
          <strong>Inter</strong> typeface by Rasmus Andersson, SIL Open Font License 1.1, served from this site.
        </li>
        <li>
          <strong>Lucide</strong> icons, ISC License.
        </li>
        <li>
          <strong>React</strong> and <strong>React Router</strong>, MIT License.
        </li>
      </ul>

      <h2>Changes</h2>
      <p>These terms may be updated. The date above shows the latest version.</p>
    </>
  );
}

function RefundContent() {
  return (
    <>
      <h1>Refund Policy</h1>
      <p className="legal-updated">Last updated {UPDATED}</p>

      <h2>This service</h2>
      <p>
        Support Desk is free to use. We do not charge for accounts, questions, WhatsApp messages or support requests,
        and there are no subscriptions, trials that turn into paid plans, or hidden fees. Because we never take
        payment, there is nothing to refund.
      </p>
      <p>
        Standard messaging rates from your mobile network may apply when you use WhatsApp. These are charged by your
        provider, not by us.
      </p>

      <h2>Orders from the store</h2>
      <p>
        Refunds for products you ordered are handled by the store under its own refund policy, which the assistant
        answers from. The assistant can tell you the policy and the status of your own refund requests, but it cannot
        approve or issue refunds. To request a refund or dispute a charge, use “Talk to a person” in the assistant;
        payment disputes are always handed to a person.
      </p>

      <h2>Contact</h2>
      <p>
        See the <Link to="/contact">Contact page</Link>.
      </p>
    </>
  );
}

const STORAGE_ROWS: Array<[string, string, string, string]> = [
  ['support.refreshToken', 'Essential', 'Keeps you signed in', 'Until you sign out or the session expires (7 days by default)'],
  ['support.chat.*', 'Essential', 'Your current assistant chat in this browser tab', 'Until the tab is closed'],
  ['support.consent', 'Essential', 'Remembers your cookie choice', 'Until you change it'],
  ['support.theme', 'Preference', 'Light or dark theme', 'Until you change it'],
  ['support.utm.pending', 'Optional', 'Campaign parameters while you decide', 'Until the tab is closed'],
  ['support.utm', 'Optional', 'Campaign that brought you here, sent once with sign-up', '30 days'],
];

function CookieContent() {
  return (
    <>
      <h1>Cookie Policy</h1>
      <p className="legal-updated">Last updated {UPDATED}</p>

      <p>
        Support Desk does not use advertising, analytics or tracking cookies, and does not share browser data with
        advertisers. It uses your browser’s local and session storage, which works like cookies, for the items below.
      </p>

      <h2>What we store</h2>
      <div className="table-wrap">
        <table className="table legal-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Purpose</th>
              <th>Kept for</th>
            </tr>
          </thead>
          <tbody>
            {STORAGE_ROWS.map(([name, type, purpose, kept]) => (
              <tr key={name}>
                <td>
                  <code>{name}</code>
                </td>
                <td>{type}</td>
                <td>{purpose}</td>
                <td>{kept}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Your choice</h2>
      <p>
        Essential storage is needed for the site to work and is always used. Optional storage is used only if you
        choose “Allow optional” in the cookie banner. You can change your choice at any time with “Cookie settings” at
        the bottom of any public page. Choosing “Essential only” deletes any saved campaign parameters.
      </p>

      <h2>Third parties</h2>
      <p>
        If you use “Continue with Google” on the sign-in page, Google loads its sign-in button and may set its own
        cookies under Google’s privacy policy. No other third-party scripts are loaded.
      </p>
    </>
  );
}

const TITLES: Record<LegalKind, string> = {
  privacy: 'Privacy Policy',
  terms: 'Terms of Service',
  refunds: 'Refund Policy',
  cookies: 'Cookie Policy',
};

const CONTENT: Record<LegalKind, () => ReactNode> = {
  privacy: PrivacyContent,
  terms: TermsContent,
  refunds: RefundContent,
  cookies: CookieContent,
};

export function PublicPageShell({ children }: { children: ReactNode }) {
  return (
    <div className="legal">
      <SkipLink />
      <header className="legal-header">
        <Link to="/" className="legal-brand">
          <span className="brand-mark" aria-hidden="true">
            <Bot size={16} />
          </span>
          Support Desk
        </Link>
        <Link to="/" className="link">
          <ArrowLeft size={14} aria-hidden="true" /> Home
        </Link>
      </header>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer className="legal-footer">
        <PublicFooterLinks />
        <Copyright />
      </footer>
      <BackToTop />
    </div>
  );
}

export function LegalPage({ kind }: { kind: LegalKind }) {
  useEffect(() => {
    document.title = `${TITLES[kind]} · Support Desk`;
    window.scrollTo(0, 0);
  }, [kind]);

  const Content = CONTENT[kind];
  return (
    <PublicPageShell>
      <article className="legal-body">
        <Content />
      </article>
    </PublicPageShell>
  );
}
