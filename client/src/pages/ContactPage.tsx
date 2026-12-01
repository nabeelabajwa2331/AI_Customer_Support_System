import { Bot, LifeBuoy, Mail, MessageCircle, UserPlus } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { FaqList } from '../components/FaqList';
import { PublicPageShell } from './LegalPage';

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL?.trim() || null;

export function ContactPage() {
  const { user } = useAuth();

  useEffect(() => {
    document.title = 'Contact · Support Desk';
  }, []);

  return (
    <PublicPageShell>
      <article className="legal-body contact-page">
        <h1>Contact us</h1>
        <p>The quickest way to an answer is the AI assistant. A person takes over whenever you ask.</p>

        <div className="contact-options">
          {user ? (
            <>
              <Link to="/assistant" className="contact-option">
                <Bot size={20} aria-hidden="true" />
                <strong>Ask the assistant</strong>
                <span>Answers about your orders, refunds and our policies. Press “Talk to a person” any time.</span>
              </Link>
              <Link to="/tickets" className="contact-option">
                <LifeBuoy size={20} aria-hidden="true" />
                <strong>My requests</strong>
                <span>Follow and reply to requests our team is handling.</span>
              </Link>
              <Link to="/settings?tab=whatsapp" className="contact-option">
                <MessageCircle size={20} aria-hidden="true" />
                <strong>WhatsApp</strong>
                <span>Link your number to ask the assistant and get replies on WhatsApp.</span>
              </Link>
            </>
          ) : (
            <>
              <Link to="/login" state={{ from: '/assistant' }} className="contact-option">
                <Bot size={20} aria-hidden="true" />
                <strong>Sign in to get help</strong>
                <span>Ask the assistant about your orders, or press “Talk to a person”.</span>
              </Link>
              <Link to="/register" className="contact-option">
                <UserPlus size={20} aria-hidden="true" />
                <strong>Create a free account</strong>
                <span>Needed so we can look at your own orders and reply to you.</span>
              </Link>
            </>
          )}
          {SUPPORT_EMAIL ? (
            <a href={`mailto:${SUPPORT_EMAIL}`} className="contact-option">
              <Mail size={20} aria-hidden="true" />
              <strong>Email</strong>
              <span>{SUPPORT_EMAIL}</span>
            </a>
          ) : null}
        </div>

        <p className="muted small">
          Never send passwords or full card numbers. Security problems, payment disputes and safety issues are always
          handled by a person.
        </p>

        <h2 id="faq">Frequently asked questions</h2>
        <FaqList />
      </article>
    </PublicPageShell>
  );
}
