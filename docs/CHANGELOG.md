# Changelog

## Smoother navigation, tappable Home tiles, generic keywords (2026-12-25)

- **Home:** the Income, Invested and Net savings tiles open the matching transactions for the selected period and accounts (Income/Invested by category group, Net savings = everything in the period).
- **Filter label:** the transaction list says what it's showing ("Income · December 2026", "Investment · HDFC Bank Savings ••0500 · FY 2026-27"), built from the filters behind the Filters sheet (`filterSummary`, `rangeLabel`); tap it to edit them.
- **Navigation:** every screen that isn't a bottom-nav tab has a Back button in the header (history back, or the parent screen when opened directly). Tabs opened from a Home drill-down show Back too.
- **Motion (CSS only, no new dependency; off with reduced motion):** screens fade up on navigation, titles slide in, Home cards and transaction days rise in one after another, the active tab gets a pill, and tappable cards and the + button press in.
- **Keywords (dictionary v2):** 79 generic shop words, e.g. food, chai/chaiwala, bakery and sweets → Restaurants & dining; mart, supermart, dairy, milk and provisions → Grocery; bus and travels → Bus; train, rail and railways → Train; flight, airlines and airways → Flight; cab and taxi → Cab/auto. Whole words only, so "business" or "martin" don't match. Existing uncategorized rows pick them up with Inbox → Auto-categorize.

## One payee per shop, whatever UPI ID it used (2026-12-25)

- **Masked VPAs** (`*********AGTJ@PTYS`, as HDFC prints them since late 2026) no longer count as an identity: the payee is keyed by name and `vpa` is left empty. **Paytm QR VPAs** (`paytmqr…`) key by the shop's name too, because one shop uses several QR codes. Before this, one shop could be split across several payees, so "all past + future" labelled only some of its rows.

## Expired sign-in no longer shows "Failed to fetch" (2026-12-25)

- When the Cloudflare Access session expires, API calls are redirected to the Access login on another origin, which `fetch` can't follow, and the service worker kept serving the cached page without ever passing Access. The API client now uses `redirect: 'manual'`, recognises the redirect and navigates through the new `GET /api/auth/return?to=<path>` (never served by the service worker), so Access shows its login and the user lands back on the same page. Network failures get a readable message instead of "Failed to fetch".

## No R2 (2026-12-20)

- **Fix: quick swipes on list rows were sometimes ignored.** The release handler read the drag offset from the last render, so on a slow device (or CI runner) a fast flick could look shorter than it was. It now reads a live ref (`useRowGestures`), with a test that dispatches the gesture without re-renders. This was the flaky `categorize.spec.ts` swipe E2E that kept CI red since November.

- **Runs without R2**, so the account needs no payment method. Import previews are stored in D1 (`import_previews`, migration `0006`) in chunks under D1's row limit, deleted on commit, and pruned by the daily job after 7 days. The R2 binding, `GET /api/imports/:id/file` and the "Original" link in import history are gone.

## Excel statement import (2026-12-20)

- **No account setup needed.** Import defaults to "Detect from the statement": the account number printed on the statement picks the matching account (same last 4 digits), or the app adds one — named from the bank and last 4 digits, with the opening balance worked out from the first row's running balance (`describeStatementAccount`, `matchStatementAccount`). Picking an account by hand still works.

- **Statement files stay on the device.** `POST /api/imports` takes `{accountId, fileName, fileSize, sha256}` (JSON) instead of the file; nothing is written to R2 for new imports. Import history shows "Original" only for older imports that have a stored file (`hasFile`).
- **IDFC FIRST savings (.xlsx)**: new `idfc_savings_v1` profile, told apart from Axis (same column names) by a `signature` on the rows above the header. Fixture `fixtures/idfc/savings.xlsx` and a real BIFF8 `fixtures/hdfc/savings-legacy.xls` (both generated, made-up data) with golden files and a reconciliation test against each statement's own summary.
- **Footer**: "End of the Statement" (IDFC wording) now ends parsing like "End of Statement".
- **Preview**: total debit and credit with counts; rows that aren't transactions, with the reason (`parseGrid` → `skippedRows`, device-only); tap a category to change it. A pick applies to the same payee in that statement, is saved as manual, and is remembered for that payee.
- **Clear errors** for password-protected and damaged Excel files (`SpreadsheetReadError`), shown under the file picker.
- **Narrations**: IDFC `IMPS-OPM/…`, `IFT/…`, `BB/CHQ DEP/…` and HDFC `FT-A2AINT01 - …` now give the real payee; HDFC debit-card `ME DC SI` → `card`, `DC INTL … DCC` → `charges`, `UPIRET` → `upi`. Salary-by-month and dividend narrations keep one payee across months and years, and glued dividend markers (`DIV25`, `FINDIV`) reach the `dividend` keyword.

## Phase 6 — Hardening (2026-11-06)

- **PDF statements**, including password-protected ones. pdf.js 6.4 runs in the browser (lazy chunk, not precached), and the password is used for one decrypt call and never saved, logged or sent. `pdfPagesToGrid` (shared, pure) turns positioned text into the same grid a spreadsheet gives, so detection, the mapping wizard and `parseGrid` work unchanged. It handles tight headers that pdf.js merges, two-line headers, repeated page headers, mid-word wraps (joined without a space), merged amount cells, and falls back to column gaps when there is no header. Fixtures: `hdfc/savings-protected.pdf` (RC4-128, password `SAMPLE1234`, two pages) and `icici/savings.pdf`, generated by `packages/shared/scripts/generate-pdf-fixtures.ts`. The server accepts `.pdf` (magic bytes checked) and keeps the original, still-encrypted file.
- **Backup & restore** (More → Backup & restore). Exports every owned table as one JSON file (`kharcha-backup-YYYY-MM-DD.json`, format v1), paged so each request stays within Free-plan CPU. Restore runs start (wipe, one batch) → chunks → links → finish (checks row counts). Each step checks columns, JSON columns and ownership of every reference. Restoring is repeatable: if it stops halfway, restoring the same file again fixes it. The page warns when a restore didn't finish.
- **Performance at ~11k transactions:**
  - The list's index now matches its order (migration 0005), so a page no longer sorts every row.
  - Exports are paged (2,500 rows per request; one 11k-row response was about 18 ms of JSON CPU).
  - List rows are memoized and off-screen days skip layout. Scrolling to 3,000 rows went from 69 long tasks (8.4 s) to 3 (0.4 s) at 4× CPU slowdown.
- **Lighthouse** (mobile, simulated slow 4G + 4× CPU, local): Home 53 → 85, Transactions 84 → 87, Reports 78 → ~81; accessibility 95–100 → 100.
  - Every screen except Home is code-split.
  - vaul loads only when a sheet first opens.
  - The below-the-fold trend chart renders when it scrolls into view.
  - A static header shell paints before JavaScript, and dashboard skeletons match the final layout (CLS 0.37 → 0.08).
  - Card titles are now `h2`; chip tabs no longer set `aria-pressed`.
  - PWA installability is checked through Chrome's own installability API (Lighthouse 12+ no longer has a PWA category).
- **Security review** (`docs/SECURITY.md`):
  - A CSRF guard refuses cross-site writes (`Sec-Fetch-Site` / `Origin`).
  - Uploaded files are stored with a content type taken from their extension.
  - Restores validate JSON columns with the API's schemas.
  - A stored column mapping that no longer parses no longer breaks the import screen.
  - `robots.txt` plus `X-Robots-Tag: noindex`.

## Phase 5 — Extra ingestion (2026-11-02)

- **Paste bank SMS** (`/import/sms`): parsed in the browser (`packages/shared/src/alerts`, HDFC/ICICI/SBI/Axis/Kotak formats, golden fixture `fixtures/alerts/`). Skips OTPs, collect requests, reminders, failed txns and promos. Matches accounts by printed last digits, with a per-row account/date fix-up. Then it reuses the statement preview → commit pipeline (one `imports` row per account, `source = sms`): dedup, transfers, categorization, history, revert.
- **E-mail alerts** (optional): Worker `email()` handler. `ALERT_SENDERS` allow-list (envelope sender), 256 KB cap, postal-mime parsing, HTML → text. Transactions land as `needs_review`, owned by the first `ALLOWED_EMAILS` user. Needs review shows as a Transactions filter with "Confirm shown"; saving such a transaction from the edit sheet also confirms it. `POST /api/transactions/confirm`.
- **Statement ↔ alert matching**: SMS/e-mail rows compare as "no narration" for near-duplicates. A statement row that matches one confirms it and replaces its rebuilt details with the bank's (`alertsConfirmed`). Near-duplicate matching is now one-to-one (exclusive).
- **Workers AI suggestions** (`AI_ENABLED` + `AI` binding, off by default): `POST /api/categorization/ai-suggest` (≤20 rows). The model picks from a numbered list of your categories; output is validated, and suggestions are stored as `ai_suggested_category_id` / `ai_confidence` (migration 0004). The inbox shows them as an "AI · %" chip plus an **Ask AI** action. An optional setting auto-applies suggestions at ≥90% (`categorized_by = ai`, undoable); a categorization re-run keeps AI categories when nothing else matches.
- `/api/me` reports `features.ai` / `features.emailAlerts`.

## Phase 4 — Reports & health score (2026-11-02)

- **Dashboard (Home)**:
  - Week / Month / Year / Custom periods: Monday weeks, financial year when chosen, prev/next, account filter; all kept in the URL.
  - Spent as the hero figure, with Income, Invested, Net savings and Savings rate tiles, each with a ▲/▼ change vs the previous period.
  - "Where it went": a segmented bar plus a list that drills from group to categories to transactions.
  - Spending trend chart.
  - A note when received money is uncategorized.
- **Reports** (`/reports`, one filter row for every tab):
  - **Health**: an explainable 0–100 score with band, seven components (value, target, verdict, status), the biggest drivers, and rule-based suggestions (e.g. "Food delivery averaged ₹6,800/month…; cutting to ₹4,000 raises your savings rate by 3.1 pts"). A Targets sheet covers year mode, savings/investment targets, the 50/30/20 split and the emergency fund.
  - **Trends**: weekly/monthly/yearly income vs spend vs invested; spend by category stacked (top 5 + Other); category table with MoM, YoY and 3- and 12-month rolling averages.
  - **When**: calendar heatmap, average spend by weekday, spend by week of month, highest-spend days (with their biggest transactions), weeks and months.
  - **Where**: what changed vs the previous period, top categories and payees (ranked bars), biggest single spends.
  - **Budgets**: monthly per category or group, "this month only" overrides, meters with 80%/100% states and a run-rate projection.
  - **Recurring**: subscriptions, rent, SIPs and EMIs detected automatically, with next expected date, new / price-changed / stopped flags, hide/show, and the monthly total.
  - **Report**: printable statement (print → PDF) and **XLSX** download (Summary, By category, By counterparty, Transactions).
- **Export** of any filtered transaction list to XLSX or CSV (split parts as rows, formula-injection safe).
- API: `v_ledger` view; report, budget, recurring, settings and export endpoints; daily cron (recurring refresh, 180-day audit pruning). All aggregation is in SQL.
- Charts follow the dataviz method:
  - validated palette with separately chosen light and dark steps
  - thin bars, hairline grids
  - tooltips, legends and a table view on every chart
  - status shown as icon + label, privacy blur everywhere (including axis ticks)
- `pnpm seed:demo`: 12 months of realistic demo data (deterministic, idempotent; `--months`/`--scale` for perf work).
- Fixed along the way:
  - a period with no data scored as healthy
  - health for a future period scored the current month
  - an invalid custom range kept its label
  - demo accounts could trigger transfer hints in imports
- Tests:
  - shared: 63 new (health score table incl. the spec's example, recurring detection, budgets, insights, exports and formula injection; reports module 99%)
  - API: 19 new integration tests (hand-computed ledger with refunds, splits, transfers and uncategorized; FY buckets; Monday weeks; budgets with overrides; recurring with price change; export; cron; isolation)
  - web: 12 new unit tests
  - E2E: 3 new flows × 2 viewports (dashboard totals + drill-down, health/budgets/report, XLSX + CSV export); the overflow check now covers every Reports tab

## Phase 3 — Categorization engine (2026-11-02)

- **Normalization** of Indian bank narrations: channel, UPI ID, IFSC/bank code, RRN/UTR, clean payee name and remark, and a canonical payee key (UPI ID first). Covers UPI slash and HDFC dash formats, NEFT/IMPS/RTGS, ACH/NACH mandates, POS/card descriptors (city suffixes, truncated `PVT LI`), ATM, interest, charges and cheque clearing.
- **Pipeline** `rules → learned labels → keyword dictionary` (manual categories are never touched). Every result records why: `rule:Rent`, `learned:swiggy@ybl`, `keyword:zomato`. The edit sheet shows it as "Why: …".
- **Keyword dictionary** as versioned JSON (~590 Indian merchant names and patterns across 57 categories), longest match wins, refunds from merchants net off their category, and channel fallbacks for ATM, interest and charges.
- **Imports** now preview the payee and proposed category per row, create payees, apply rule tags and notes, and track rule and label hit counts. **ATM withdrawals** are suggested as a transfer to Cash and create the Cash-side entry.
- **Learn from label**: "Always categorize _payee_ as _category_?" offers This one only, All future, or All past + future (with the count first). It can be scoped to money out/in and to an account, and one Undo reverts everything. It's offered from the inbox, on swipe, and after changing a category in the edit sheet.
- **Needs labelling inbox** (`/inbox`) with one-tap suggestion chips (this payee's history first), multi-select bulk labelling with Undo, and "Auto" re-run. Counts appear on Home and More.
- **Transactions list**: swipe left to recategorize, long-press (or **Select**) to multi-select and bulk-label.
- **Rules & learned labels** (`/more/rules`):
  - condition builder (description/payee/UPI ID contains, is or matches a pattern; amount; direction; account; payment type)
  - regex safety checks
  - "Test against my history"
  - Save & apply to past, with Undo
  - reorder, enable/disable, hit counts
  - learned labels: change, disable, forget
- **Payees** (`/more/payees`): search, rename, merge duplicates. Future imports of a merged payee land on the target.
- **Undo** generalized to single and bulk recategorize, apply-learned, apply-rule, re-runs and learned-label changes, in one atomic D1 batch that never clobbers later edits.
- Free-plan engineering: per-row engine cost ≈ 5.7 µs; re-runs and apply-rule are chunked at 250 rows per request and rate-limited once per run; all bulk writes use `json_each` (`INSERT … SELECT`, `UPDATE … FROM`).
- Fixed: chunked jobs would have hit the per-user rate limit on long histories. Fixed a Phase 2 race where a freshly saved column mapping could be ignored (and the wizard shown again) if the file was chosen before saved profiles loaded; found by stress-running E2E (`--repeat-each=4`, 136/136 green).
- Tests: 211 new shared tests (normalizer table for every bank, dictionary goldens, rule and regex safety, pipeline precedence; categorize module 99%). 23 new API integration tests (learn scopes and undo, bulk, inbox suggestions, rules test/apply, ATM Cash leg, payee merge, rate limiting, isolation). 4 new E2E flows × 2 viewports, including spec §11's "label + apply to future, next import auto-labels".

## Phase 2 — Statement import (2026-11-01)

- **Import flow** (`/import`): choose account and file (CSV/TXT/XLS/XLSX, up to 5 MB / 3,000 rows). The format is auto-detected, then the preview shows new rows, already-imported rows, possible duplicates (opt-in), unreadable rows, transfer suggestions and balance reconciliation. Commit is atomic and protected against double commits.
- **Built-in profiles** for HDFC, ICICI, SBI, Axis and Kotak, each for savings/current and credit cards (10 total). The **mapping wizard** handles anything else with a live parse preview, and mappings can be saved per account so the next import is one tap.
- **Dedup**: per-row fingerprints with occurrence numbering (genuine repeats survive, overlapping re-imports never duplicate), a same-file warning, and near-duplicate detection against manual entries.
- **Transfers**: self-transfer and credit-card bill-payment pairing across accounts, single-leg hints when the other side isn't imported, accepted pairs linked with a shared group and the system category.
- **Import history** (`/more/imports`): counts and status, download the original from R2, revert an import.
- Original statements are stored privately in R2. Upload/preview/commit/revert are rate-limited per user.
- Engine: one pure `parseGrid` for profiles and the wizard. SheetJS 0.20.3 is pinned from the official CDN (npm `xlsx` 0.18.5 has CVEs) and lazy-loaded in its own chunk. PapaParse handles CSV.
- **Performance**: fingerprints moved from WebCrypto SHA-256 to MurmurHash3-128, and matching is bucketed by amount. Preview CPU dropped from ~250 ms to ~37 ms per 3,000 rows (~12 µs/row).
- Tests: 10 golden-file fixtures (+ deterministic XLSX generator), 114 import-engine unit tests (shared ≥ 99% statements), 18 new API integration tests (dedup, near-dups, transfers, reconciliation, double-commit, revert, isolation), 3 new E2E flows × 2 viewports.

## Phase 1 — Core CRUD (2026-11-01)

- **Accounts**: create/edit/archive/delete (delete only when empty), SQL-computed balances, credit cards entered as an "outstanding" amount, seeded Cash account.
- **Categories**: add groups/categories, rename, icon + color, "counts as" type (need/want/investment/…), move between groups, archive (cascades from groups), merge (moves transactions, splits, rules, learned labels, budgets). System categories are protected.
- **Transactions**: one-hand bottom-sheet add/edit with expense/income toggle, category picker, remembered last account, date, payee autocomplete, note, tags, splits with live "₹x left/Balanced", reimbursable flag + link to the reimbursing credit, delete with Undo.
- **Transaction list**: infinite scroll grouped by day with daily in/out totals, debounced search (narration, payee, note, amount), filter chips (expense/income/uncategorized) and a filter sheet (accounts, category or whole group, date presets/range, tag). Filters live in the URL.
- **Home**: net balance, account balances, recent transactions.
- API: 61 integration tests (validation, ownership/tenant isolation, cursor pagination, filters, merge, undo). E2E: add, validate, split + delete/undo, filters/search, category management, no horizontal overflow on every screen at 360/390 px.
- Fixed: long unbreakable names overflowed the layout on small phones, causing mobile zoom-out and mis-taps. Sheet actions are now sticky at the bottom.

## Phase 0 — Foundation (2026-11-01)

- pnpm monorepo (`apps/web`, `apps/api`, `packages/shared`) with strict TypeScript, ESLint (flat), Prettier, Husky + lint-staged.
- `packages/shared`: INR money helpers (Indian grouping, paise parsing), IST date/week/FY helpers, versioned category seed (69 categories incl. system), shared enums and Zod API schemas. 100% coverage.
- D1 schema for all 16 tables via Drizzle, with CHECK constraints, report indexes and partial indexes; migrations `0000_init` and `0001_expression_indexes`.
- Hono Worker: Access JWT middleware (JWKS, iss/aud/exp, email allow-list, service-token health access, fail-closed dev bypass), secure headers, structured PII-free logging, JSON errors, `GET /api/health`, `/api/me`, `/api/categories`. Idempotent, concurrency-safe per-user seeding on first login.
- React 19 PWA shell: bottom nav (Home · Transactions · Add · Reports · More), dark/light/system theme, privacy blur, installable manifest + generated icons, offline app shell (API responses are never cached by the SW), update prompt.
- `wrangler.toml` with dev / preview / production environments on `*.kunalnevrekar.workers.dev`.
- CI (format, lint, typecheck, schema drift, build, coverage, Playwright E2E), opt-in preview/production deploy workflows, Dependabot, `scripts/bootstrap-cloudflare.sh`, `docs/DEPLOYMENT.md`.
