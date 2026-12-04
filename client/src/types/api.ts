
export type Role = 'CUSTOMER' | 'SUPPORT_AGENT' | 'ADMIN';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  createdAt: string;
  updatedAt: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: string;
  user: User;
}

export interface ChatSource {
  chunkId: string;
  documentId: string;
  chunkIndex: number;
  tokenCount: number | null;
  distance: number;
  similarity: number;
  document: {
    id: string;
    title: string;
    source: string | null;
    sourceType: string | null;
    mimeType: string | null;
  };
}

export interface InvestigationFinding {
  step: 'order_lookup' | 'recent_orders' | 'account_summary' | 'service_status';
  status: 'found' | 'not_found' | 'unavailable';
  label: string;
}

export type EscalationReason =
  | 'CUSTOMER_REQUEST'
  | 'UNRESOLVED'
  | 'SECURITY'
  | 'SAFETY'
  | 'PAYMENT_DISPUTE'
  | 'LEGAL';
export type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
export type TicketPriority = 'NORMAL' | 'HIGH' | 'URGENT';

export interface TicketRef {
  id: string;
  number: number;
  status: TicketStatus;
}

export type ChatEscalation =
  | { status: 'suggested' }
  | { status: 'created' | 'existing'; reason: EscalationReason; ticket: TicketRef };

export interface ChatAnswer {
  answer: string;
  sources: ChatSource[];
  findings?: InvestigationFinding[];
  conversationId?: string;
  chatLogId?: string | null;
  escalation?: ChatEscalation;
}

export interface EscalationResult {
  ticket: TicketRef;
  reason: EscalationReason;
  alreadyOpen: boolean;
}

interface PersonRef {
  id: string | null;
  name: string;
}

export interface TicketSummary {
  id: string;
  number: number;
  subject: string;
  reason: EscalationReason;
  priority: TicketPriority;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  assignedTo: PersonRef | null;
  /** Staff only. */
  customer?: PersonRef;
}

export interface TicketList {
  tickets: TicketSummary[];
  total: number;
  page: number;
  pageSize: number;
  statusCounts: Record<TicketStatus, number>;
}

export interface TranscriptEntry {
  question: string;
  answer: string | null;
  outcome: ChatOutcome;
  findings: Array<Pick<InvestigationFinding, 'status' | 'label'>>;
  sources: string[];
  at: string;
}

export interface TicketMessage {
  id: string;
  body: string;
  authorRole: Role;
  createdAt: string;
  author: PersonRef | null;
}

export interface TicketDetail {
  id: string;
  number: number;
  subject: string;
  reason: EscalationReason;
  priority: TicketPriority;
  status: TicketStatus;
  transcript: TranscriptEntry[];
  /** Staff only. */
  context?: {
    reasonText: string;
    trigger: 'automatic' | 'customer';
    accountSnapshot: string | null;
    accountFindings: InvestigationFinding[];
  };
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  customer: { id: string; name: string; email?: string };
  assignedTo: PersonRef | null;
  messages: TicketMessage[];
}

export interface StaffMember {
  id: string;
  name: string;
  role: Role;
}

export type DocumentStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';

export interface KnowledgeDocument {
  id: string;
  title: string;
  source: string | null;
  mimeType: string | null;
  status: DocumentStatus;
  chunkCount: number;
  characterCount: number | null;
  version?: number;
  createdAt: string;
  updatedAt: string;
  createdBy: { id: string; name: string } | null;
}

export interface UploadedDocument {
  id: string;
  title: string;
  status: DocumentStatus;
  chunkCount: number;
  version?: number;
}

export interface ApiKeySummary {
  id: string;
  name: string;
  /** First characters of the key, e.g. "sdk_Ab3dE6gH". */
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface OrderSyncResult {
  orderNumber: string;
  status: 'created' | 'updated';
  linked: boolean;
  /** For new orders not yet on an account; send it to the customer. */
  claimUrl?: string;
}

export interface TelegramLinkStatus {
  enabled: boolean;
  botUsername: string | null;
  linked: boolean;
}

export interface TelegramLinkCode {
  code: string;
  expiresAt: string;
  botUsername: string | null;
  /** Opens the bot with the code pre-filled; null when the bot name is not configured. */
  deepLink: string | null;
}

export type IncidentImpact = 'DEGRADED' | 'PARTIAL_OUTAGE' | 'MAJOR_OUTAGE';
export type IncidentStatus = 'INVESTIGATING' | 'IDENTIFIED' | 'MONITORING' | 'RESOLVED';

export interface ServiceIncident {
  id: string;
  title: string;
  message: string;
  component: string | null;
  impact: IncidentImpact;
  status: IncidentStatus;
  startedAt: string;
  resolvedAt: string | null;
  updatedAt: string;
  /** Staff only. */
  createdBy?: { id: string; name: string } | null;
}

export interface IncidentInput {
  title: string;
  message: string;
  component?: string;
  impact: IncidentImpact;
  status?: Exclude<IncidentStatus, 'RESOLVED'>;
}

export interface SearchResult {
  chunkId: string;
  documentId: string;
  chunkIndex: number;
  content: string;
  tokenCount: number | null;
  distance: number;
  similarity: number;
  document: ChatSource['document'];
}

export interface AdminUser extends User {
  questionCount: number;
  documentCount: number;
  /** Campaign that brought the user, only when they consented; absent from older servers. */
  signupSource?: string | null;
}

export interface UserList {
  users: AdminUser[];
  total: number;
  page: number;
  pageSize: number;
  roleCounts: Record<Role, number>;
}

export type ChatOutcome =
  | 'ANSWERED'
  | 'NOT_SPECIFIED'
  | 'NO_EVIDENCE'
  | 'ACTION_UNAVAILABLE'
  | 'ESCALATED'
  | 'FAILED';

export interface ChatAnalytics {
  days: number;
  since: string;
  totals: {
    questions: number;
    byOutcome: Record<ChatOutcome, number>;
    answerRate: number | null;
    averageLatencyMs: number | null;
    activeUsers: number;
  };
  daily: Array<{ date: string; questions: number; unanswered: number }>;
  recentUnanswered: Array<{
    id: string;
    question: string;
    outcome: ChatOutcome;
    createdAt: string;
    user: { id: string; name: string } | null;
  }>;
  topDocuments: Array<{ id: string; title: string; citations: number }>;
  /** Present for administrators only. */
  users?: { total: number; newInPeriod: number };
}

export interface HealthStatus {
  success: boolean;
  service: string;
  status: string;
}
