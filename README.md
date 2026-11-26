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

To try it locally, give an existing account some demo orders and refunds:

```bash
cd server
npm run seed-demo-orders -- customer@example.com            # add 5 demo orders
npm run seed-demo-orders -- customer@example.com --replace  # replace that user's orders
```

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
