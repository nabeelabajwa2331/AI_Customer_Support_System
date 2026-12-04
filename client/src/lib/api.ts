import type {
  AdminUser,
  ApiKeySummary,
  OrderSyncResult,
  AuthTokens,
  ChatAnalytics,
  ChatAnswer,
  EscalationResult,
  HealthStatus,
  IncidentInput,
  IncidentStatus,
  KnowledgeDocument,
  Role,
  SearchResult,
  ServiceIncident,
  StaffMember,
  TelegramLinkCode,
  TelegramLinkStatus,
  TicketDetail,
  TicketList,
  TicketMessage,
  TicketPriority,
  TicketStatus,
  UploadedDocument,
  User,
  UserList,
} from '../types/api';
import type { Utm } from './utm';

function queryString(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const suffix = query.toString();
  return suffix ? `?${suffix}` : '';
}

// Locally the Vite proxy serves /api; in production the API host is set at build time.
const BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '/api').replace(/\/+$/, '');
const REFRESH_KEY = 'support.refreshToken';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// Access token in memory only; the rotating refresh token survives reloads.
let accessToken: string | null = null;
let refreshInFlight: Promise<AuthTokens | null> | null = null;
let onSessionExpired: (() => void) | null = null;

function readRefreshToken(): string | null {
  try {
    return localStorage.getItem(REFRESH_KEY);
  } catch {
    return null;
  }
}

function writeRefreshToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(REFRESH_KEY, token);
    else localStorage.removeItem(REFRESH_KEY);
  } catch {
    // Storage unavailable (private mode): the session simply won't survive a reload.
  }
}

export function setSession(tokens: AuthTokens | null): void {
  accessToken = tokens?.accessToken ?? null;
  writeRefreshToken(tokens?.refreshToken ?? null);
}

export function hasStoredSession(): boolean {
  return readRefreshToken() !== null;
}

export function setSessionExpiredHandler(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

async function parseError(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as {
    code?: string;
    message?: string;
    details?: unknown;
  } | null;

  return new ApiError(
    response.status,
    body?.code ?? `HTTP_${response.status}`,
    body?.message ?? 'Something went wrong. Please try again.',
    body?.details,
  );
}

/** Concurrent callers share one request. */
export function refreshSession(): Promise<AuthTokens | null> {
  const refreshToken = readRefreshToken();
  if (!refreshToken) return Promise.resolve(null);

  refreshInFlight ??= fetch(`${BASE_URL}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  })
    .then(async (response) => {
      if (!response.ok) {
        setSession(null);
        return null;
      }
      const tokens = (await response.json()) as AuthTokens;
      setSession(tokens);
      return tokens;
    })
    .catch(() => null)
    .finally(() => {
      refreshInFlight = null;
    });

  return refreshInFlight;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  auth?: boolean;
  signal?: AbortSignal;
}

async function send(path: string, { method = 'GET', body, auth = true, signal }: RequestOptions) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const isForm = body instanceof FormData;

  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;

  return fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    signal,
  });
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response: Response;

  try {
    response = await send(path, options);

    if (response.status === 401 && options.auth !== false && readRefreshToken()) {
      const tokens = await refreshSession();
      if (!tokens) {
        onSessionExpired?.();
        throw new ApiError(401, 'SESSION_EXPIRED', 'Your session has expired. Please sign in again.');
      }
      response = await send(path, options);
    }
  } catch (error) {
    if (error instanceof ApiError || (error instanceof DOMException && error.name === 'AbortError')) {
      throw error;
    }
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check that the API is running.');
  }

  if (!response.ok) throw await parseError(response);

  return (await response.json()) as T;
}

export const api = {
  login: (email: string, password: string) =>
    request<AuthTokens>('/auth/login', { method: 'POST', body: { email, password }, auth: false }),

  register: (input: {
    name: string;
    email: string;
    password: string;
    acceptTerms: boolean;
    ageConfirmed: boolean;
    utm?: Utm;
  }) => request<{ user: User }>('/auth/register', { method: 'POST', body: input, auth: false }),

  deleteAccount: async (confirmEmail: string) => {
    await request('/auth/me', { method: 'DELETE', body: { confirmEmail } });
    setSession(null);
  },

  logout: async () => {
    const refreshToken = readRefreshToken();
    setSession(null);
    if (refreshToken) {
      await request('/auth/logout', { method: 'POST', body: { refreshToken }, auth: false }).catch(
        () => undefined,
      );
    }
  },

  googleConfig: () =>
    request<{ enabled: boolean; clientId: string | null }>('/auth/google/config', { auth: false }),

  loginWithGoogle: (credential: string) =>
    request<AuthTokens>('/auth/google', { method: 'POST', body: { credential }, auth: false }),

  me: () => request<{ user: User }>('/auth/me').then((body) => body.user),

  updateProfile: (name: string) =>
    request<{ user: User }>('/auth/me', { method: 'PATCH', body: { name } }).then((b) => b.user),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<AuthTokens>('/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    }).then((tokens) => {
      setSession(tokens);
      return tokens;
    }),

  health: () => request<HealthStatus>('/health', { auth: false }),

  askQuestion: (question: string, conversationId?: string, signal?: AbortSignal) =>
    request<ChatAnswer>('/chat', {
      method: 'POST',
      body: conversationId ? { question, conversationId } : { question },
      signal,
    }),

  escalate: (conversationId: string, note?: string) =>
    request<EscalationResult>('/tickets', {
      method: 'POST',
      body: note ? { conversationId, note } : { conversationId },
    }),

  listTickets: (params: { status?: TicketStatus; assigned?: 'me' | 'none'; page?: number } = {}) =>
    request<TicketList>(`/tickets${queryString(params)}`),

  getTicket: (id: string) =>
    request<{ ticket: TicketDetail }>(`/tickets/${encodeURIComponent(id)}`).then((b) => b.ticket),

  replyToTicket: (id: string, body: string) =>
    request<{ message: TicketMessage }>(`/tickets/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: { body },
    }).then((b) => b.message),

  updateTicket: (
    id: string,
    patch: { status?: TicketStatus; priority?: TicketPriority; assignedToId?: string | null },
  ) => request(`/tickets/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),

  listStaff: () => request<{ staff: StaffMember[] }>('/tickets/staff').then((b) => b.staff),

  listDocuments: () =>
    request<{ documents: KnowledgeDocument[] }>('/knowledge/documents').then((b) => b.documents),

  deleteDocument: (id: string) =>
    request(`/knowledge/documents/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  uploadDocument: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ document: UploadedDocument }>('/knowledge/upload', {
      method: 'POST',
      body: form,
    }).then((b) => b.document);
  },

  replaceDocument: (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ document: UploadedDocument }>(
      `/knowledge/documents/${encodeURIComponent(id)}/file`,
      { method: 'PUT', body: form },
    ).then((b) => b.document);
  },

  /** Nothing is saved if any row is invalid; the error's details list the rows. */
  importOrdersCsv: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ results: OrderSyncResult[] }>('/admin/orders/import', {
      method: 'POST',
      body: form,
    }).then((b) => b.results);
  },

  listApiKeys: () => request<{ keys: ApiKeySummary[] }>('/admin/api-keys').then((b) => b.keys),

  /** The full key is in the response only this once. */
  createApiKey: (name: string) =>
    request<{ apiKey: ApiKeySummary & { key: string } }>('/admin/api-keys', {
      method: 'POST',
      body: { name },
    }).then((b) => b.apiKey),

  revokeApiKey: (id: string) =>
    request(`/admin/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  claimOrder: (token: string) =>
    request<{ orderNumber: string }>('/orders/claim', { method: 'POST', body: { token } }),

  telegramStatus: () => request<TelegramLinkStatus>('/telegram/link'),

  createTelegramLinkCode: () =>
    request<TelegramLinkCode>('/telegram/link-code', { method: 'POST' }),

  unlinkTelegram: () => request('/telegram/link', { method: 'DELETE' }),

  listIncidents: (includeResolved = false) =>
    request<{ incidents: ServiceIncident[] }>(
      `/status${includeResolved ? '?include=resolved' : ''}`,
    ).then((b) => b.incidents),

  createIncident: (input: IncidentInput) =>
    request<{ incident: ServiceIncident }>('/status/incidents', {
      method: 'POST',
      body: input,
    }).then((b) => b.incident),

  updateIncident: (
    id: string,
    patch: Partial<Omit<IncidentInput, 'status'>> & { status?: IncidentStatus },
  ) =>
    request<{ incident: ServiceIncident }>(`/status/incidents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    }).then((b) => b.incident),

  searchKnowledge: (query: string, topK = 5) =>
    request<{ results: SearchResult[] }>('/knowledge/search', {
      method: 'POST',
      body: { query, topK },
    }).then((b) => b.results),

  listUsers: (params: { search?: string; role?: Role; page?: number; pageSize?: number } = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') query.set(key, String(value));
    }
    const suffix = query.toString();
    return request<UserList>(`/admin/users${suffix ? `?${suffix}` : ''}`);
  },

  updateUserRole: (id: string, role: Role) =>
    request<{ user: AdminUser }>(`/admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { role },
    }).then((b) => b.user),

  deleteUser: (id: string) => request(`/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  analytics: (days = 30) =>
    request<{ analytics: ChatAnalytics }>(`/admin/analytics?days=${days}`).then((b) => b.analytics),
};
