# AI_Customer_Support_System

## Account investigation

When a signed-in customer asks about their own orders or refunds ("Where is my
order?", "Has ORD-10234 shipped?", "What's the status of my refund?"), the
assistant reads that customer's records and answers from them, combined with
the policy documents. How it works:

- `server/src/investigation/planner.ts` decides in code which records a
  question needs. The model never chooses what to read.
- `server/src/investigation/account.tools.ts` holds the only queries. Every
  query is scoped to the authenticated user's id. Another customer's order is
  reported exactly like a missing one, so order numbers cannot be probed.
- Order age is compared to "within N days" policy windows in code
  (`buildElapsedDayChecks`), because small models compare numbers unreliably.
- The assistant can read records but never change them (no refunds or
  cancellations).
- Each answer returns `findings` (what was checked), which are shown in the chat
  and logged in `chat_logs.investigations`.

## Website compliance

`docs/COMPLIANCE.md` lists how the site handles each legal, privacy and
accessibility item: the Privacy, Terms, Refund and Cookie pages; the cookie
banner and optional UTM tracking; consent and the minimum age (16) at sign-up;
self-service account deletion; colour contrast; keyboard use; and the
third-party code in use. Set `VITE_SUPPORT_EMAIL` when building the client to
show a support email on the Contact page.

## Channels: web chat and Telegram

Both channels use the same decision logic
(`server/src/services/support-turn.service.ts`): automatic hand-over for
sensitive messages, evidence-based answers with conversation history, and
logging. Channels differ only in how messages arrive and are shown.

**Telegram** (`server/src/channels/telegram/`):

- A chat is anonymous until the customer links it with a one-time code from
  **Settings → Telegram** (single use, expires after 10 minutes, stored only as
  a hash). Unlinked chats get general policy answers only: no account data is
  read and nothing is handed over in their name.
- Linked chats get the full assistant: their own orders and refunds, service
  status, follow-ups, and hand-over. Commands: `/new` (new conversation),
  `/human [message]` (talk to a person), `/stop` or `/unlink`, `/help`.
- After a hand-over, messages go into the support request instead of the
  assistant, and staff replies and "resolved" notices are sent to the chat.
- Only private chats are served. Webhook requests must carry
  `TELEGRAM_WEBHOOK_SECRET`; duplicates are ignored, and each chat has the same
  per-minute limit as the web chat.
- Setup: `.env.example` and `docs/DEPLOYMENT.md` (section 6). Locally:
  `npm run telegram -- poll`.

A WhatsApp channel (Meta Cloud API) was built and tested earlier but removed:
Meta requires business verification before a WhatsApp account may send messages.
It is in the Git history (commit `be71479`) if it is needed later.

## Orders from the store's own system

Admins create an API key under **Integrations**. The store's system then sends
new and changed orders to `POST /api/integrations/orders`. Orders are linked
automatically only to accounts with a confirmed email (Google sign-in). Other
customers add an order with the one-time claim link returned for it. See
`docs/ORDERS_API.md`.

## Conversation context

Follow-up questions are understood in the context of the same conversation:

- `POST /api/chat` reads the last 4 answered turns of the conversation from the
  server's own `chat_logs` (never from the browser) and gives them to the model
  as earlier messages. Facts must still come from the evidence in the latest
  message; earlier answers are context only.
- "Has it shipped?" after "Where is ORD-10234?" looks up ORD-10234: the planner
  carries order numbers from the last 2 questions when the new question refers
  back ("it", "that one"). Lookups stay scoped to the signed-in customer.
- If a short follow-up ("what about express?") matches no policy on its own,
  retrieval is retried once with the previous question included.

## Service status (operational evidence)

Staff record known problems under **Service status** (`/status`). When a
customer reports an error or outage ("checkout keeps failing", "the site is
down"), the planner adds a `service_status` step and the assistant gets a
SERVICE STATUS section listing unresolved incidents, or a note that none are
reported (which it must not treat as proof the service works).

- Customers see active problems above the assistant chat.
- Ticket snapshots include the service status at escalation time.
- API: `GET /api/status` (any signed-in user; staff may add
  `?include=resolved`), `POST /api/status/incidents` and
  `PATCH /api/status/incidents/:id` (staff only).

## Keeping knowledge current

Admins can upload a new version of a document (`PUT /api/knowledge/documents/:id/file`,
or the upload icon on each row of the Knowledge Base). Old passages are
replaced in a single transaction, so the assistant never mixes versions, and
the version number shown in the list goes up. An identical file is rejected
(`DOCUMENT_UNCHANGED`). Questions the assistant could not answer appear in the
Overview analytics, which shows where documentation needs updating.

If retrieved passages contradict each other, the assistant is instructed to
say so and show both, rather than pick one.

To try account investigation locally, give an existing account some demo orders and refunds:

```bash
cd server
npm run seed-demo-orders -- customer@example.com            # add 5 demo orders
npm run seed-demo-orders -- customer@example.com --replace  # replace that user's orders
```

## Human escalation

The assistant hands a conversation to a person in three ways:

| When | What happens |
|---|---|
| Security, safety, payment-dispute or legal wording ("someone logged into my account", "it caught fire", "charged twice", "my lawyer") | A ticket opens automatically (urgent or high priority). The model is **not** called, and the customer gets a fixed reply. |
| The customer asks for a person ("talk to a human") | A ticket opens automatically with normal priority. |
| The assistant could not answer or act, or could not reach the account system | The answer offers a **Talk to a person** button. Customers can also use it from the chat toolbar at any time. |

- Detection is deterministic (`server/src/escalation/detector.ts`) and tested
  against look-alike questions that must *not* escalate.
- Conversations are stored on the server (`conversations` table; `POST /api/chat`
  accepts and returns `conversationId`), so a ticket's transcript comes from
  server logs, not from anything the browser sends.
- A ticket stores the transcript, the reason, and a snapshot of the customer's
  orders and account at that moment. The reason and snapshot are staff-only.
- One open ticket per conversation. Later escalations add to it and can raise
  its priority.
- Customers see only their own requests (others return 404) and see staff
  replies signed "Support team". Only staff change status, priority or
  assignment, and tickets can only be assigned to staff.
- API: `POST /api/tickets`, `GET /api/tickets`, `GET /api/tickets/:id`,
  `POST /api/tickets/:id/messages`, `PATCH /api/tickets/:id` (staff),
  `GET /api/tickets/staff` (staff).

There are no email notifications yet: customers see replies under
**My requests**, and agents see new tickets under **Support tickets**.

> **Migrations:** `prisma migrate dev` does not know about the hand-made
> pgvector index `document_chunks_embedding_hnsw_idx` and adds a `DROP INDEX`
> for it to every generated migration. Delete that line before applying.
> `tests/migration-definition.test.ts` fails if a migration still contains it.

## Testing

The automated test suite requires a dedicated PostgreSQL database. Configure it in
`server/.env`:

```env
DATABASE_URL="postgresql://.../ai_customer_support?schema=public"
TEST_DATABASE_URL="postgresql://.../ai_customer_support_test"
```

`TEST_DATABASE_URL` is validated before tests run. The suite fails fast if it is
missing, malformed, contains a fragment or an ambiguous database path, uses an
empty or non-public schema, or targets the same database as `DATABASE_URL`. Use
the `public` schema or omit the `schema` parameter. `schema=test` is rejected
because the legacy `test` schema can reproduce the pgvector `vector` type and
search-path failure.

Run the suite from `server/` with `npm test`. The full suite is not read-only:
integration setup applies Prisma migrations to `TEST_DATABASE_URL`, and the
repository integration test inserts and deletes test rows. Use a disposable test
database, never a production database. Unit-only checks:

```bash
npx vitest run --config vitest.unit.config.ts
```
