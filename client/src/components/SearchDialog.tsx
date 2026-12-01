import { CornerDownLeft, FileText, HelpCircle, LayoutGrid, Search } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import { useFocusTrap } from '../hooks/useFocusTrap';
import { FAQ } from '../lib/faq';

export interface SearchEntry {
  title: string;
  description: string;
  to: string;
  kind: 'page' | 'help' | 'legal';
  keywords?: string;
}

const KIND_ICON: Record<SearchEntry['kind'], LucideIcon> = {
  page: LayoutGrid,
  help: HelpCircle,
  legal: FileText,
};

const KIND_LABEL: Record<SearchEntry['kind'], string> = {
  page: 'Page',
  help: 'Help',
  legal: 'Policy',
};

const PUBLIC_ENTRIES: SearchEntry[] = [
  { title: 'Contact', description: 'Ways to reach a person', to: '/contact', kind: 'page', keywords: 'help support human agent email' },
  { title: 'Privacy Policy', description: 'What data is collected and why', to: '/privacy', kind: 'legal', keywords: 'data gdpr personal information delete' },
  { title: 'Terms of Service', description: 'Rules for using the service', to: '/terms', kind: 'legal', keywords: 'agreement licence license' },
  { title: 'Refund Policy', description: 'Fees and refunds for this service', to: '/refunds', kind: 'legal', keywords: 'money fees price cost free' },
  { title: 'Cookie Policy', description: 'Browser storage and your choices', to: '/cookies', kind: 'legal', keywords: 'cookies consent storage utm tracking' },
  ...FAQ.map((item) => ({
    title: item.q,
    description: item.a,
    to: '/contact#faq',
    kind: 'help' as const,
  })),
];

function score(entry: SearchEntry, words: string[]): number {
  const title = entry.title.toLowerCase();
  const rest = `${entry.description} ${entry.keywords ?? ''}`.toLowerCase();
  let total = 0;
  for (const word of words) {
    if (title.includes(word)) total += title.startsWith(word) ? 3 : 2;
    else if (rest.includes(word)) total += 1;
    else return 0;
  }
  return total;
}

export function SearchDialog({ pages, onClose }: { pages: SearchEntry[]; onClose: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useFocusTrap(dialogRef);

  useEffect(() => inputRef.current?.focus(), []);

  const results = useMemo(() => {
    const entries = [...pages, ...PUBLIC_ENTRIES];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return entries.filter((e) => e.kind === 'page').slice(0, 8);
    return entries
      .map((entry) => ({ entry, score: score(entry, words) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((r) => r.entry);
  }, [pages, query]);

  useEffect(() => setActive(0), [query]);

  function go(entry: SearchEntry) {
    onClose();
    navigate(entry.to);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') onClose();
    else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter' && results[active]) {
      event.preventDefault();
      go(results[active]);
    }
  }

  return (
    <div className="modal-backdrop search-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Search the site"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <label className="search-field">
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">Search</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search pages, help and policies…"
            role="combobox"
            aria-expanded="true"
            aria-controls="search-results"
            aria-activedescendant={results[active] ? `search-result-${active}` : undefined}
            aria-autocomplete="list"
          />
          <kbd>Esc</kbd>
        </label>

        <ul id="search-results" className="search-results" role="listbox" aria-label="Results">
          {results.map((entry, index) => {
            const Icon = KIND_ICON[entry.kind];
            return (
              <li
                key={`${entry.kind}-${entry.title}`}
                id={`search-result-${index}`}
                role="option"
                aria-selected={index === active}
                className={index === active ? 'is-active' : ''}
                onMouseEnter={() => setActive(index)}
                onClick={() => go(entry)}
              >
                <Icon size={16} aria-hidden="true" />
                <span className="search-result-text">
                  <strong>{entry.title}</strong>
                  <span>{entry.description}</span>
                </span>
                <span className="search-result-kind">{KIND_LABEL[entry.kind]}</span>
                {index === active ? <CornerDownLeft size={14} aria-hidden="true" /> : null}
              </li>
            );
          })}
        </ul>
        {results.length === 0 ? (
          <p className="search-empty">No results for “{query}”. Try another word, or ask the AI assistant.</p>
        ) : null}
      </div>
    </div>
  );
}
