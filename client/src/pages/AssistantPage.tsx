import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  Copy,
  FileText,
  LifeBuoy,
  Plus,
  SearchCheck,
  SearchX,
  SendHorizontal,
  Sparkles,
} from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { Avatar } from '../components/Avatar';
import { ApiError, api } from '../lib/api';
import { formatPercent } from '../lib/format';
import type {
  ChatEscalation,
  ChatSource,
  InvestigationFinding,
  ServiceIncident,
  TicketRef,
} from '../types/api';

interface Message {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  at: string;
  sources?: ChatSource[];
  findings?: InvestigationFinding[];
  escalation?: ChatEscalation;
}

/** One chat, as kept in sessionStorage. The server holds the real transcript. */
interface ChatState {
  messages: Message[];
  /** Server conversation the next question continues; absent for a new chat. */
  conversationId?: string;
  /** Support request opened from this conversation, if any. */
  ticket?: TicketRef;
}

const FINDING_ICONS = { found: SearchCheck, not_found: SearchX, unavailable: AlertTriangle } as const;

// A cold model can take ~45s on CPU; the backend allows 120s.
const SLOW_NOTICE_MS = 8_000;
const MAX_QUESTION_LENGTH = 2_000;
export const CHAT_STORAGE_PREFIX = 'support.chat.';

const SUGGESTIONS = [
  'Where is my order?',
  'What is the status of my refund?',
  'What is your refund policy?',
  'Can I still return my last order?',
];

function loadChat(key: string): ChatState {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return { messages: [] };
    const parsed = JSON.parse(raw) as ChatState | Message[];
    // Older versions stored only the message array.
    return Array.isArray(parsed) ? { messages: parsed } : { ...parsed, messages: parsed.messages ?? [] };
  } catch {
    return { messages: [] };
  }
}

function saveChat(key: string, chat: ChatState): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ...chat, messages: chat.messages.slice(-60) }));
  } catch {
    // Storage full or unavailable: history just won't survive navigation.
  }
}

function handoverText(ticket: TicketRef, alreadyOpen: boolean): string {
  return alreadyOpen
    ? `Your conversation is already with our support team (request #${ticket.number}). A member of the team will reply to you there.`
    : `I've passed your conversation to our support team (request #${ticket.number}). A member of the team will reply to you there. You can follow it under My requests.`;
}

function uniqueDocuments(sources: ChatSource[]): ChatSource[] {
  const best = new Map<string, ChatSource>();
  for (const source of sources) {
    const existing = best.get(source.documentId);
    if (!existing || source.similarity > existing.similarity) best.set(source.documentId, source);
  }
  return [...best.values()].sort((a, b) => b.similarity - a.similarity);
}

function errorText(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Please try again.';
  if (error.code === 'RATE_LIMITED') return 'You are sending questions quickly. Please wait a minute and try again.';
  if (error.status === 502) return 'The AI model is unavailable right now. Please try again shortly.';
  return error.message;
}

/** Renders **bold** inline. Everything else stays plain text (no HTML injection). */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>,
  );
}

/** Paragraphs and "-" / "1." lists, which small models commonly produce. */
function RichText({ text }: { text: string }) {
  const blocks = text.trim().split(/\n{2,}/);
  return (
    <>
      {blocks.map((block, i) => {
        const lines = block.split('\n');
        if (lines.every((line) => /^\s*([-*•]|\d+[.)])\s+/.test(line))) {
          const ordered = /^\s*\d/.test(lines[0]!);
          const items = lines.map((line, j) => <li key={j}>{inline(line.replace(/^\s*([-*•]|\d+[.)])\s+/, ''))}</li>);
          return ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
        }
        return <p key={i}>{inline(block)}</p>;
      })}
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked; nothing to do.
    }
  }
  return (
    <button type="button" className="message-action" onClick={() => void copy()} aria-label="Copy answer">
      {copied ? <Check size={14} /> : <Copy size={14} />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

export function AssistantPage() {
  const { user, hasRole } = useAuth();
  const storageKey = `${CHAT_STORAGE_PREFIX}${user?.id ?? 'anonymous'}`;
  const [initial] = useState(() => loadChat(storageKey));
  const [messages, setMessages] = useState<Message[]>(initial.messages);
  const [conversationId, setConversationId] = useState<string | undefined>(initial.conversationId);
  const [ticket, setTicket] = useState<TicketRef | undefined>(initial.ticket);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [slow, setSlow] = useState(false);
  const [incidents, setIncidents] = useState<ServiceIncident[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const controller = useRef<AbortController | null>(null);
  const isStaff = hasRole('ADMIN', 'SUPPORT_AGENT');
  const busy = pending || escalating;

  useEffect(
    () => saveChat(storageKey, { messages, conversationId, ticket }),
    [storageKey, messages, conversationId, ticket],
  );

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  useEffect(() => () => controller.current?.abort(), []);

  // Known service problems, shown above the chat. Best effort: a failure just
  // hides the notice (the assistant still checks status when asked).
  useEffect(() => {
    let cancelled = false;
    api
      .listIncidents()
      .then((list) => {
        if (!cancelled) setIncidents(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  function push(message: Omit<Message, 'id' | 'at'>) {
    setMessages((current) => [
      ...current,
      { ...message, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: new Date().toISOString() },
    ]);
  }

  async function ask(question: string) {
    push({ role: 'user', text: question });
    setDraft('');
    setPending(true);
    setSlow(false);

    controller.current = new AbortController();
    const slowTimer = window.setTimeout(() => setSlow(true), SLOW_NOTICE_MS);

    try {
      const result = await api.askQuestion(question, conversationId, controller.current.signal);
      if (result.conversationId) setConversationId(result.conversationId);
      if (result.escalation && result.escalation.status !== 'suggested') setTicket(result.escalation.ticket);
      push({
        role: 'assistant',
        text: result.answer,
        sources: result.sources,
        findings: result.findings,
        escalation: result.escalation,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      push({ role: 'error', text: errorText(error) });
    } finally {
      window.clearTimeout(slowTimer);
      setPending(false);
      setSlow(false);
      inputRef.current?.focus();
    }
  }

  async function talkToPerson() {
    if (!conversationId || busy) return;
    setEscalating(true);
    try {
      const result = await api.escalate(conversationId);
      setTicket(result.ticket);
      push({
        role: 'assistant',
        text: handoverText(result.ticket, result.alreadyOpen),
        escalation: {
          status: result.alreadyOpen ? 'existing' : 'created',
          reason: result.reason,
          ticket: result.ticket,
        },
      });
    } catch (error) {
      push({ role: 'error', text: errorText(error) });
    } finally {
      setEscalating(false);
    }
  }

  function newChat() {
    setMessages([]);
    setConversationId(undefined);
    setTicket(undefined);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const question = draft.trim();
    if (question && !busy) void ask(question);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSubmit(event);
    }
  }

  const empty = messages.length === 0 && !busy;

  return (
    <div className="assistant">
      <div className="assistant-toolbar">
        <div className="assistant-title">
          <span className="assistant-badge" aria-hidden="true">
            <Sparkles size={16} />
          </span>
          <div>
            <h1>AI Assistant</h1>
            <p>Answers come from the knowledge base and your own order records, with sources.</p>
          </div>
        </div>
        {messages.length > 0 ? (
          <div className="assistant-actions">
            {ticket ? (
              <Link to={`/tickets/${ticket.id}`} className="button button-secondary">
                <LifeBuoy size={16} aria-hidden="true" /> Request #{ticket.number}
              </Link>
            ) : conversationId ? (
              <button type="button" className="button button-secondary" onClick={() => void talkToPerson()} disabled={busy}>
                <LifeBuoy size={16} aria-hidden="true" /> Talk to a person
              </button>
            ) : null}
            <button type="button" className="button button-secondary" onClick={newChat} disabled={busy}>
              <Plus size={16} aria-hidden="true" /> New chat
            </button>
          </div>
        ) : null}
      </div>

      {incidents.length > 0 ? (
        <div className="incident-notice" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <div>
            <strong>
              {incidents.length === 1 ? 'Known problem' : `${incidents.length} known problems`} right now
            </strong>
            <ul>
              {incidents.map((incident) => (
                <li key={incident.id}>
                  <span className="incident-notice-title">{incident.title}</span>
                  {' — '}
                  {incident.message}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <div className="chat-panel">
        <div className="message-list" ref={listRef} aria-live="polite">
          {empty ? (
            <div className="chat-welcome">
              <span className="chat-welcome-icon" aria-hidden="true">
                <Bot size={26} />
              </span>
              <h2>How can we help{user ? `, ${user.name.split(' ')[0]}` : ''}?</h2>
              <p>
                {isStaff
                  ? 'Test how the assistant answers customers. Order questions use the orders on your own account.'
                  : 'Ask about your orders, refunds or our policies. Answers are based on your order records and our published documents.'}
              </p>
              <div className="suggestions">
                {SUGGESTIONS.map((suggestion) => (
                  <button key={suggestion} type="button" className="suggestion" onClick={() => void ask(suggestion)}>
                    {suggestion}
                  </button>
                ))}
              </div>
              <p className="chat-welcome-note">
                The assistant can check your own orders and refunds, but it can't change them or issue refunds. You can
                ask for a person at any time.
              </p>
            </div>
          ) : null}

          {messages.map((message) => (
            <div key={message.id} className={`message message-${message.role}`}>
              {message.role === 'user' ? (
                user ? <Avatar name={user.name} size="sm" /> : null
              ) : (
                <span className="message-avatar" aria-hidden="true">
                  <Bot size={16} />
                </span>
              )}
              <div className="message-content">
                <div className="message-body">
                  <RichText text={message.text} />
                  {message.findings && message.findings.length > 0 ? (
                    <div className="sources">
                      <span className="sources-label">Checked</span>
                      {message.findings.map((finding, index) => {
                        const Icon = FINDING_ICONS[finding.status];
                        return (
                          <span key={`${finding.step}-${index}`} className={`finding-chip is-${finding.status}`}>
                            <Icon size={13} aria-hidden="true" />
                            {finding.label}
                          </span>
                        );
                      })}
                    </div>
                  ) : null}
                  {message.sources && message.sources.length > 0 ? (
                    <div className="sources">
                      <span className="sources-label">Sources</span>
                      {uniqueDocuments(message.sources).map((source) => (
                        <span key={source.documentId} className="source-chip" title={source.document.source ?? undefined}>
                          <FileText size={13} aria-hidden="true" />
                          {source.document.title}
                          {isStaff ? <span className="source-score">{formatPercent(source.similarity)}</span> : null}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {message.escalation && message.escalation.status !== 'suggested' ? (
                    <Link to={`/tickets/${message.escalation.ticket.id}`} className="escalation-link">
                      <LifeBuoy size={14} aria-hidden="true" />
                      View request #{message.escalation.ticket.number}
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  ) : null}
                  {message.escalation?.status === 'suggested' && !ticket && conversationId ? (
                    <div className="escalation-offer">
                      <span>Not what you needed?</span>
                      <button
                        type="button"
                        className="button button-secondary button-sm"
                        onClick={() => void talkToPerson()}
                        disabled={busy}
                      >
                        <LifeBuoy size={14} aria-hidden="true" /> Talk to a person
                      </button>
                    </div>
                  ) : null}
                </div>
                <div className="message-meta">
                  <time dateTime={message.at}>{timeFormat.format(new Date(message.at))}</time>
                  {message.role === 'assistant' ? <CopyButton text={message.text} /> : null}
                </div>
              </div>
            </div>
          ))}

          {busy ? (
            <div className="message message-assistant">
              <span className="message-avatar" aria-hidden="true">
                <Bot size={16} />
              </span>
              <div className="message-content">
                <div className="message-body">
                  <span className="typing" aria-label="Assistant is thinking">
                    <span />
                    <span />
                    <span />
                  </span>
                  {slow ? (
                    <p className="muted small">
                      Still working. The first answer after a quiet period can take up to a minute while the server starts.
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <form className="composer" onSubmit={handleSubmit}>
          <div className="composer-box">
            <label htmlFor="question" className="sr-only">
              Your question
            </label>
            <textarea
              ref={inputRef}
              id="question"
              rows={1}
              placeholder="Ask about your orders, refunds or our policies..."
              value={draft}
              maxLength={MAX_QUESTION_LENGTH}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={busy}
            />
            <button
              type="submit"
              className="button button-primary composer-send"
              disabled={busy || !draft.trim()}
              aria-label="Send question"
            >
              <SendHorizontal size={18} aria-hidden="true" />
            </button>
          </div>
          <p className="composer-hint">
            <kbd>Enter</kbd> to send · <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line
          </p>
        </form>
      </div>
    </div>
  );
}
