import '../styles/landing.css';

import { ChevronDown, Search } from 'lucide-react';
import { useId, useMemo, useState } from 'react';

import { FAQ } from '../lib/faq';
import type { FaqEntry } from '../lib/faq';

function FaqItem({ q, a, reveal }: FaqEntry & { reveal: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={`faq-item ${open ? 'is-open' : ''}`} {...(reveal ? { 'data-reveal': true } : {})}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={id}>
        <span>{q}</span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      <div className="faq-answer" id={id} role="region" aria-hidden={!open}>
        <p>{a}</p>
      </div>
    </div>
  );
}

/** Searchable FAQ. `reveal` opts into the landing page's scroll animation. */
export function FaqList({ reveal = false }: { reveal?: boolean }) {
  const [query, setQuery] = useState('');
  const items = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return FAQ.filter((item) => {
      const text = `${item.q} ${item.a}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [query]);

  return (
    <div className="faq-list">
      <label className="faq-search">
        <Search size={16} aria-hidden="true" />
        <span className="sr-only">Search the FAQ</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search questions…"
        />
      </label>
      <p className="sr-only" aria-live="polite">
        {items.length} {items.length === 1 ? 'question' : 'questions'} shown
      </p>
      {items.map((item) => (
        <FaqItem key={item.q} {...item} reveal={reveal && !query} />
      ))}
      {items.length === 0 ? (
        <p className="faq-empty">No questions match “{query}”. Try another word, or ask the AI assistant.</p>
      ) : null}
    </div>
  );
}
