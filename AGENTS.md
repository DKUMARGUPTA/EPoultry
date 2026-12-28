# AGENTS.md — How agents work in this repo (TaulCam / EPoultry)

This is the entry point for every AI agent session working on this repository. Read this file
first, then the skill that matches your task. Modeled on `mattpocock/skills` (skills +
shared language + AGENTS.md pointer pattern) and `anthropics/knowledge-work-plugins`
(domain plugin + router + reference/gotchas pattern).

## The product (60-second context)

TaulCam v7 — poultry flock management SaaS with AI photo/audio analysis. Next.js 15 App
Router + React 18 + Prisma 6. Dev: SQLite (`prisma/schema.prisma`). Prod: Supabase Postgres
(`prisma/schema.postgres.prisma`) on Vercel. Tenancy is farm-scoped (`user.farmId`,
`canAccessFarm()`), auth is scrypt + session cookie (`lib/auth.js`), every mutation writes an
`ActivityLog` row (`lib/log.js`). Plans/features gate via `lib/plans.js`.

## Non-negotiable rules (every task, every session)

1. **Security first.** Every query filtered by `user.farmId`; cross-farm access returns 404,
   not 403. No secrets in code, logs or docs. Auth changes go through the owner.
2. **No fake data.** Demo/seed data only behind explicit dev guards; production never shows
   invented numbers. Missing data is reported as missing, never as zero.
3. **Tests mandatory.** New logic gets a DB-free test in `scripts/test-*.mjs` wired into CI;
   schema changes touch BOTH schema files (`npm run test:parity` must stay green).
4. **Clean commits.** One logical change per commit, message style matches `git log`.
5. **Ambiguity → ask the owner** unless the owner said "continue without asking"; then choose
   the most reasonable interpretation and record it in WORKLOG.

## Zero-error gate (before every push)

```
npm test            # test-math + test-engine
npm run test:parity # schema.prisma ↔ schema.postgres.prisma
npm run build       # prisma generate + next build
```

GitHub Actions runs the same gate on every push to `main`. Never push red.

## Session protocol

1. Read the tail of `WORKLOG.md` (session log) — know what is already done. Do not repeat
   completed work.
2. Read the skill for your task area (map below). Skills live in `skills/`.
3. Do the work, run the zero-error gate, commit, push.
4. Append a session entry to `WORKLOG.md` (what, evidence: commit sha / CI run / verify
   output, findings, open decisions).

## Skill map

| Task area | Skill | Type |
|---|---|---|
| Anything ERP (accounts, inventory, ledger, accounting, money, stock, bills, GST, close) | [`skills/erp-router`](skills/erp-router/SKILL.md) | model-invoked router — start here |
| Chart of accounts, account codes, posting classification | [`skills/accounts`](skills/accounts/SKILL.md) | model-invoked |
| Journal entries, GL, trial balance, reconciliation, period lock | [`skills/ledger`](skills/ledger/SKILL.md) | model-invoked |
| Feed/medicine/vaccine/egg stock, FEFO/FIFO, valuation, reorder | [`skills/inventory`](skills/inventory/SKILL.md) | model-invoked |
| Vouchers, day-book, bills, payments, GST invoices, month-end close | [`skills/accounting`](skills/accounting/SKILL.md) | model-invoked |

Every ERP skill requires the shared invariants first:

- [`skills/_shared/conventions.md`](skills/_shared/conventions.md) — tenancy, money, schema
  parity, posting rules (read before writing any ERP code)
- [`skills/_shared/glossary.md`](skills/_shared/glossary.md) — the shared domain language
  (use these exact words in code, UI, tests and WORKLOG)
- [`skills/_shared/gotchas.md`](skills/_shared/gotchas.md) — the mistakes that corrupt books

The ERP build plan itself is [`docs/erp-roadmap.md`](docs/erp-roadmap.md) (phases A–D, open
owner decisions). Non-ERP work (CV, scans, platform) follows this file's rules only.

## Extending the skills

Adding a rule to `_shared/` or a step to a skill is a docs commit (allowed without asking).
Changing what "correct" means for money, tenancy or the ledger requires owner approval —
record it as a decision in WORKLOG and `docs/erp-roadmap.md` §5.
