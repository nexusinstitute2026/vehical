# LK (PVT) LTD — Fleet & Financial Manager

## Optimized Software Requirements & Build Instructions for Coding Agents

> **How to use this file:** Give this whole file to the coding agent as the single source of truth.
> The agent must build in the phase order in §11, test each phase, and report what was
> completed, what was tested, and what is blocked. Do not invent extra features.
> Where this file gives a default, use the default instead of asking the owner.

---

## 0. Agent Operating Rules (read first)

1. **Build an MVP that works end-to-end**, not a large unfinished system. Every screen
   must work with real Firestore data — no placeholder/mock data in the final build
   (seed data in §11 is the only exception, and it must be clearly removable).
2. **Fixed stack — do not substitute without a written reason:**
    - Frontend: **Vite + React + TypeScript**, React Router, Tailwind CSS, Recharts.
     (Next.js is *not* needed: no SEO/SSR requirement; Vite + Firebase Hosting is
     simpler and cheaper to deploy.)
    - Backend: **Firebase Auth, Cloud Firestore, Firebase Storage, Firebase Hosting.**
    - Import parsing: **SheetJS (`xlsx`)** in the browser. Validation: **Zod**.
    - Keep dependencies minimal. No state library unless proven necessary
     (React context + Firestore listeners are enough).
3. **Never use Firebase Test Mode.** Ship real security rules from Phase 1 (§8).
4. **No secrets in the repo.** Firebase web config goes in `.env` (`VITE_FIREBASE_*`);
   commit only `.env.example`. Never commit service-account keys.
5. **Money:** currency is **LKR**. Store amounts as numbers rounded to 2 decimals;
   round every calculated money value to 2 decimals before saving; display as
   `LKR 165,500.00`. Never store money as a formatted string.
6. **Dates:** business timezone is **Asia/Colombo (+05:30)**. Every record stores both
   `businessDate` (`"YYYY-MM-DD"` string, used for filtering/grouping) and
   `createdAt`/`updatedAt` server timestamps. Never derive the business date from a
   UTC timestamp — that shifts records across midnight.
7. **Language:** UI in **English + Sinhala** with a language toggle. Key driver-form
   labels: `මුදල (Amount)`, `සනාත කිරීම (Proof)`, `මනු කියැවීම (Odometer)`.
   All user-facing strings go through one i18n dictionary, not hard-coded in components.
8. **Mobile-first.** The driver/operator uses a phone. Large inputs, large buttons,
   works at 360px width. Desktop gets tables; mobile gets cards.
9. After each phase: run typecheck, lint, unit tests, and a production build.
   Fix failures before starting the next phase.

---

## 1. Project Goal

Replace the `LK (PVT) LTD` Google Sheets workbook with a web app that tracks:

- Daily vehicle rental income and mileage (vehicle **KE0595** today; design must
  allow more vehicles later without a rewrite)
- Driver earnings and fuel economics
- Business expenses, loans, and investments
- A unified accounts ledger with dashboards
- **One-time migration** of the existing spreadsheet via an import wizard

### Users and roles

| Role | Can do | Cannot do |
| --- | --- | --- |
| `admin` (owner) | Everything: users, settings/rates, import, delete, all reports | — |
| `manager` | Daily entries, expenses/other income, edit records, view all dashboards/ledger, export | Manage users, change rates, run import, hard-delete |
| `driver` | Submit daily entry (amount, odometer, proof), view own submissions and own earnings summary | See ledger, expenses, loans, other drivers, settings |

Default: email/password auth. Google Sign-In optional in a later phase.
The first registered user is promoted to `admin` by a documented one-time step
(Firebase console edit of `users/{uid}.role`), not by client code.

---

## 2. Core Design Decision — Prevent Double Counting

This is the most important rule in the system. The spreadsheet has overlapping
sheets; the app must not.

- **`vehicleLogs`** = the operational record (one per vehicle per day): rent
  collected, odometer, km, fuel, driver earnings.
- **`transactions`** = the financial ledger (income/expense). This is the *only*
  source for account balances and dashboard money totals.
- When a vehicle log has `vehicleRentLkr > 0`, the app creates **exactly one**
  linked `transactions` income record. Creating, editing, or deleting the log and
  its linked transaction happens in **one Firestore batch** — never one without
  the other. The log stores `linkedTransactionId`; the transaction stores
  `linkedVehicleLogId`.
- **Derived sheets are never imported as data:** `ACCOUNTS`, `ACCOUNTS DASHBOARD`,
  `DASHBOARD`, `Driver Income & Fuel Dashboard`, and `driver income` are
  calculations. The app recalculates them. `driver income` may be read during
  import **only to validate** the app's calculations, never to create records.
- `GOOGLE FORM` is raw intake. Its odometer/proof/amount values are **merged into**
  the matching vehicle log during import (§7), not imported as separate records.

---

## 3. Data Model (Firestore)

All collections: `createdAt`, `updatedAt` (server timestamps), `createdBy` (uid).
Deletes are **soft deletes** (`deletedAt: timestamp | null`); all queries exclude
soft-deleted records. Only `admin` can hard-delete.

### `users/{uid}`

`email`, `displayName`, `role: "admin" | "manager" | "driver"`,
`vehicleId: string | null` (for drivers), `isActive: boolean`

### `vehicles/{vehicleId}`  *(separate from accounts, so a 2nd vehicle is easy)*

`plateNumber` (e.g. `"KE0595"`), `accountId` (its ledger account, `"KE0595"`),
`driverName`, `isActive`

### `accounts/{accountId}`

`name`, `type: "vehicle" | "loan" | "investment" | "cash"`, `isActive`
Seed: `KE0595` (vehicle), `LOAN`, `INVESTMENTS`.

### `settings/fleetRates` + `settings/fleetRates/rateHistory/{id}`

Current rates: `fuelEfficiencyKmPerLiter` (default **15**),
`driverRatePerKmLkr` (default **60**), `fuelPricePerLiterLkr` (default **414**),
`effectiveFrom` (businessDate), `updatedAt`, `updatedBy`.
Every rate change also appends a `rateHistory` record. \*\*Historical records are
never recalculated when rates change\*\* — each vehicle log snapshots the rates used
(see `rateSnapshot` below).

### `vehicleLogs/{logId}`

| Field | Type / rule |
| --- | --- |
| `businessDate` | `"YYYY-MM-DD"` |
| `vehicleId`, `accountId` | strings |

| `status` | \`"received" \\ | "pending" \\ | "repair\_day" \\ | "leave"\` |

| `vehicleRentLkr` | number ≥ 0 (amount collected) |

| `odometerReading` | number \\ | null |
| `previousOdometerReading` | number \\ | null (snapshot used for the calculation) |
| `dayKm` | number \\ | null (see §4) |

| `dayKmSource` | \`"odometer" \\ | "manual" \\ | null\` |

| `petrolSpendLiters` | number \\ | null |
| `driverGrossIncomeLkr` | number \\ | null |
| `fuelCostLkr` | number \\ | null |
| `driverNetRemainLkr` | number \\ | null (may be negative — show in red, do not clamp) |

| `rateSnapshot` | `{ fuelEfficiencyKmPerLiter, driverRatePerKmLkr, fuelPricePerLiterLkr }` |
| `notes` | string |

| `proofUrl` | string \\ | null (Storage URL or legacy external URL) |
| `proofStoragePath` | string \\ | null (set only for uploaded files) |

| `includeInAccountsLedger` | boolean (see §7 cutoff rule) |

| `linkedTransactionId` | string \\ | null |
| `source` | \`"app" \\ | "import"`&#32;+&#32;`importRef\` (see §7) |
| `deletedAt` | timestamp \\ | null |

Constraint: **one active log per vehicle per businessDate.** Enforce in the UI and
service layer (query before write); if one exists, offer to edit it instead of
creating a duplicate.

### `transactions/{transactionId}`

| Field | Type / rule |
| --- | --- |
| `businessDate` | `"YYYY-MM-DD"` |

| `accountId` | \`"KE0595" \\ | "LOAN" \\ | "INVESTMENTS" \\ | …\` |

| `type` | \`"income" \\ | "expense"\` |

| `category` | string (see list below) |
| `amountLkr` | number > 0, always positive |
| `netImpactLkr` | `+amountLkr` for income, `−amountLkr` for expense (stored, so totals are a simple sum) |
| `notes` | string |
| `proofUrl`, `proofStoragePath` | as above |
| `includeInAccountsLedger` | boolean (default `true`) |

| `linkedVehicleLogId` | string \\ | null |

| `source`, `importRef`, `deletedAt` | as above |

Seed categories (admin can add more later; store as plain strings, normalized):
income — `KE0595 Income`, `Other Income`; expense — `Finance Lolc`, `Loan (BOC)`,
`Maintenance`, `Fuel`, `Other Expense`.
Legacy typos are normalized on import: `Maintance` → `Maintenance`,
`catagory` → `category`, `vehical rent` → vehicle rent, `Fual cost` → fuel cost.

### `importBatches/{batchId}`  *(makes import reversible)*

`fileName`, `sheetNames`, `startedAt`, `finishedAt`, `status: "preview" | "committed" | "rolled_back"`,
`counts: { created, updated, skipped, errors }`, `totalsBefore`, `totalsAfter`,
`options` (incl. the ledger-cutoff choice), `createdBy`.
Every imported/updated record stores `importRef: { batchId, sheetName, rowIndex }`,
so a batch can be rolled back (soft-delete its created records, restore is
best-effort for updates — warn the admin before re-importing over edited records).

### `auditLogs/{id}` *(Phase 6 / nice-to-have)*

`actorUid`, `action`, `collection`, `docId`, `before`, `after`, `at`.
At minimum, log rate changes, imports, rollbacks, and deletes.

### Required composite indexes

- `transactions`: (`deletedAt`, `includeInAccountsLedger`, `businessDate` desc),
  (`accountId`, `businessDate` desc), (`type`, `businessDate` desc)
- `vehicleLogs`: (`vehicleId`, `businessDate` desc), (`deletedAt`, `businessDate` desc)
Commit `firestore.indexes.json` and `firestore.rules` / `storage.rules` to the repo.

---

## 4. Calculation Engine (single shared module, unit-tested)

```
petrolSpendLiters   = dayKm / fuelEfficiencyKmPerLiter          (default 15 km/L)
driverGrossIncomeLkr= dayKm * driverRatePerKmLkr                (default LKR 60/km)
fuelCostLkr         = petrolSpendLiters * fuelPricePerLiterLkr  (default LKR 414/L)
driverNetRemainLkr  = driverGrossIncomeLkr − (fuelCostLkr + vehicleRentLkr)
```

Rules:

1. All four values are computed in **one pure function**
   `calculateDriverEconomics(dayKm, vehicleRentLkr, rates)` used by the form,
   the importer, and the tests. No formula is duplicated in components.
2. If `dayKm` is null (no odometer, repair day, leave), the four values are
   **null**, displayed as `—`, and excluded from totals. Never save `0` or `NaN`
   for "unknown".
3. `dayKm` from odometer: `odometerReading − previousOdometerReading`, where
   "previous" is the latest earlier log for that vehicle with a non-null odometer.
    - New reading **lower** than previous → block saving, show a clear error
     (likely a typo). An admin/manager may override with a manual `dayKm` and a
     required note explaining why (`dayKmSource: "manual"`).
    - Implausibly large jump (default: > 1,000 km/day) → warn and ask to confirm.
4. Editing an old odometer reading affects the *next* day's `dayKm`. After such an
   edit, recompute the next affected log and tell the user which record changed.
5. Rates come from `rateSnapshot` on the record. New entries snapshot the current
   rates. Imported historical entries snapshot the defaults (15 / 60 / 414) unless
   the sheet proves otherwise.
6. Worked example (use as a unit test): `dayKm = 150`, rent `LKR 3,000`, default
   rates → petrol `10 L`, driver gross `LKR 9,000`, fuel cost `LKR 4,140`,
   driver remain `LKR 1,860`.

---

## 5. Screens & Features

1. **Login** — email/password, clear error messages in both languages,
   redirect by role (driver → Daily Entry; others → Dashboard).
2. **Dashboard** (admin/manager)
    - KPI cards: Total Income, Total Expenses, Net Balance, Total Distance (km),
     Total Petrol (L), Total Driver Income, Total Fuel Cost, Total Remain for
     Driver, Total Vehicle Rent.
    - Date-range filter with presets: Today, This Week, This Month, \*\*All Time
     (default — required so totals match the spreadsheet after import)\*\*, Custom.
    - Charts: (a) daily trend with metric toggle (Income / Distance / Petrol),
     (b) grouped daily bars: Driver Income vs Fuel Cost vs Driver Remain,
     (c) expense breakdown by category (horizontal bar).
    - Every KPI/chart respects the same date filter and the
     `includeInAccountsLedger` rule for money totals.
3. **Daily Entry** (all roles; the driver's home screen)
    - Fields: date (default today, Asia/Colombo), vehicle, status, amount
     `මුදල`, odometer `මනු කියැවීම`, proof `සනාත කිරීම` (photo upload **or**
     paste a bank/Drive URL), notes.
    - Shows previous odometer and live-calculated Day KM, petrol, driver income,
     fuel cost, and remain **before** saving, so mistakes are caught early.
    - On save: creates/updates the vehicle log + linked income transaction in one
     batch (§2). Duplicate date for the vehicle → offer "edit existing".
4. **Vehicle Logs** — searchable/filterable table (date range, status), proof
   preview, edit (admin/manager), soft-delete with confirmation, CSV export.
5. **Accounts Ledger** — the unified `transactions` list.
    - Account summary table first: per account (`KE0595`, `LOAN`, `INVESTMENTS`,
     `Total`): Total Income, Total Expenses, Net Balance, Transaction Count,
     Income Share % (`account income / total income`, guard divide-by-zero → `0%`).
    - Filters: account (All/specific), type, category, date range, text search.
     Sort by date descending. Paginate or virtualize (page size 50) — never load
     the whole collection unbounded as data grows; use Firestore queries with
     `limit` + cursor. CSV/Excel export of the *filtered* view.
6. **Add Transaction** — one form for Expense and Other Income (type toggle),
   with account, category (dropdown + "add new" for admin), amount, date, notes,
   proof upload/URL. (Replaces separate EXPENSES / OTHER INCOME screens.)
7. **Driver Report** — per period: days worked, total km, gross, fuel, rent,
   remain; printable monthly summary (print stylesheet). Driver role sees only
   their own vehicle.
8. **Import** (admin only) — §7.
9. **Settings** (admin) — rates (with effective date + history view), accounts,
   vehicles, categories, users/roles, language default, data export (full JSON/CSV
   backup), import batch history with rollback.

Every list screen needs loading, empty, and error states. Every destructive
action needs a confirmation. Every form validates with Zod and shows field-level
errors in the selected language.

---

## 6. Proof Files

- Upload to Firebase Storage at `proofs/{uid}/{yyyy}/{mm}/{uuid}.{ext}`.
- Accept images (jpg/png/webp) and PDF, **max 5 MB**; compress large photos
  client-side before upload. Show upload progress and a thumbnail preview.
- Pasting an external URL (Combank receipt, Google Drive) is still allowed for
  legacy/manual entries; store it in `proofUrl` with no storage path.
- Deleting a record does **not** immediately delete its proof file (soft delete);
  hard delete (admin) removes the file too.

---

## 7. Google Sheets Import Module (mandatory)

Admin-only wizard: **Upload → Preview → Confirm → Result**, with rollback.

### Inputs

- **Primary:** `.xlsx` workbook upload (all sheets at once). Also accept per-sheet
  `.csv`. Parse in the browser with SheetJS; nothing is written before the
  preview is confirmed.
- **Optional later phase:** direct Google Sheets API sync (spreadsheet ID
  `1UGyZprK1xkIVBWJR4XWyCdqUQ9v6m1txC6789L1-P8g`). Do not block the MVP on OAuth;
  file upload first. Never embed API keys/service accounts in the frontend.

### Sheet mapping (map by column position, not header text)

| Sheet | Action | Notes |
| --- | --- | --- |
| `KE0595 INCOME` | → `vehicleLogs` (+ linked income transaction when rent > 0 and ledger-included) | Column B is the date **even though cell B1 holds a timestamp, not "DATE"**. Odometer column may contain `#REF!` (rows 23–35 in `G`). |
| `GOOGLE FORM` | Merge into matching vehicle log | Match by date (+ amount if ambiguous): fill odometer/proof/amount where the log is missing them. Unmatched rows are listed as conflicts in the preview — never silently dropped or duplicated. |
| `EXPENSES` | → `transactions` (expense) | Category from its category column, normalized (`Maintance` → `Maintenance`). |
| `OTHER INCOME` | → `transactions` (income) | Account from its account column (e.g. `LOAN`). |
| `driver income` | **Validate only** | Compare sheet values with §4 calculations; report mismatches in the preview. Create no records. |
| `ACCOUNTS`, dashboards | **Ignore** | Derived; the app recalculates them. |

### Sanitization rules

1. `#REF!`, `#DIV/0!`, `#N/A`, `#VALUE!`, `#DIV/0`, `"N/A"`, `" n"`, empty and
   whitespace-only cells → `null`. A bad cell never fails the whole import.
2. Dates: accept Excel serial dates, `YYYY-MM-DD HH:mm:ss`, `DD/MM/YYYY HH:mm:ss`;
   interpret in Asia/Colombo; store `businessDate` + timestamp.
3. Numbers: strip `LKR`, commas, and spaces; accept negatives in parentheses if
   present. Unparseable number → `null` + a warning row in the preview.
4. Trim and normalize account/category labels (case, extra spaces, known typos).
5. Rows with no date and no amount are skipped and counted as skipped.

### Ledger-parity cutoff (critical)

The spreadsheet's `ACCOUNTS` sheet only includes `KE0595 INCOME` from \*\*row 14
(2026-11-24)\*\* onward; rows 2–13 (2026-11-12 → 2026-11-23) are excluded.
The wizard therefore has a checkbox, **checked by default**:

> ☑ Match spreadsheet ledger start (include KE0595 income in Accounts only from
> 2026-11-24). Earlier rows are imported as vehicle history with
> `includeInAccountsLedger: false`.

Money totals everywhere (dashboard, account summary, ledger) count only
`includeInAccountsLedger: true` transactions. Vehicle/driver history includes
all logs regardless. The ledger screen shows a small note + toggle
"Show pre-ledger history" so the excluded rows are visible but clearly marked.

### Idempotency & preview

- Deterministic document IDs for imported records, e.g.
  `imp_ke0595_income_r14`, `imp_expenses_r3`, `imp_other_income_r2`, and the
  linked transaction `imp_ke0595_income_r14_tx`. Re-running the same import
  **updates** those documents instead of duplicating them.
- Preview shows, per sheet: rows detected, will-create, will-update, skipped,
  sanitized error cells, conflicts (unmatched GOOGLE FORM rows, calculation
  mismatches vs `driver income`), and **calculated totals vs expected totals**.
- **Expected totals for the current workbook** (recompute from the file; warn if
  different, don't hard-fail): Income **LKR 165,500**, Expenses **LKR 137,600**
  (6 expense records), Net **LKR 27,900**; Other Income includes
  LKR 80,000 (`LOAN`, 2026-11-26).
- Commit writes in Firestore batches (≤ 500 writes/batch), records an
  `importBatches` document, and shows a result screen with the same totals
  re-read from Firestore. Rollback button soft-deletes that batch's created
  records and their linked transactions.

---

## 8. Security (non-negotiable)

- Firestore + Storage rules deny everything by default; allow by role read from
  `users/{uid}.role` (or custom claims if Cloud Functions are added later).
- `driver`: create vehicle logs for their own vehicle; read own logs; no access
  to `transactions`, `settings`, other users. Drivers cannot edit a log after
  the day it was submitted (admin/manager can).
- `manager`: read/write logs + transactions; no user/rate/import management.
- `admin`: full access.
- Rules validate shape on write: required fields, `amountLkr > 0`,
  `vehicleRentLkr ≥ 0`, valid `businessDate` format, `type`/`status` enums.
  Client validation is for UX; rules are the real gate.
- Storage rules: authenticated users only; drivers write only under their own
  `proofs/{uid}/…` path; size < 5 MB; content-type image/PDF only.
- Test the rules with the Firebase Emulator (at least: unauthenticated denied,
  driver cannot read ledger, driver cannot write another vehicle's log,
  manager cannot change rates).

---

## 9. Non-Functional Requirements

- **Responsive + installable PWA** (manifest + icons); Firestore offline
  persistence enabled so the driver form works on a weak connection and syncs
  later. Show a clear "offline / syncing" indicator. (Careful: queued offline
  writes must still respect the one-log-per-day rule on reconnect — surface
  conflicts instead of duplicating.)
- **Performance:** server-side filtered queries with limits; no unbounded
  collection reads on dashboard load (aggregate from a date-bounded query;
  if data grows beyond \~10k transactions, add summary documents via a
  scheduled function — note this as future work, don't build it now).
- **Accessibility:** labels on all inputs, keyboard navigable, color is never
  the only signal (e.g. negative remain also shows a minus sign).
- **Backup/export:** admin can export all data (JSON) and each report (CSV)
  at any time. The business must never be locked in.
- **README** in the repo: setup, `.env` variables, how to create the first
  admin, how to deploy (`firebase deploy`), how to run tests/emulator.

---

## 10. Out of Scope for MVP (do not build yet)

GPS/live tracking, payroll/salary slips, invoicing, multi-company support,
native mobile apps, automatic bank sync, direct Google Sheets API sync,
WhatsApp/SMS notifications. Design should not block these later
(e.g. `vehicles` and `accounts` are already separate collections).

---

## 11. Build Order & Acceptance Criteria

**Phase 1 — Foundation**
Project scaffold, Firebase config via `.env`, Auth (login/logout), `users` +
roles, route guards, app shell with language toggle, Firestore/Storage rules

+ indexes committed, seed script (accounts, vehicle KE0595, default rates).
✔ Done when: unauthenticated user sees only login; each role lands on the
correct home screen; rules emulator tests pass.

**Phase 2 — Core data & calculations**
Calculation module (§4) with unit tests incl. the worked example; services for
`vehicleLogs` + `transactions` with atomic linked writes; Daily Entry form with
live calculations and odometer validation; Add Transaction form.
✔ Done when: entering 150 km + LKR 3,000 rent shows/saves 10 L / 9,000 /
4,140 / 1,860, creates exactly one linked income transaction, and editing or
deleting the log updates/removes that transaction in the same operation.

**Phase 3 — Import wizard**
XLSX/CSV parsing, sanitization, sheet mapping, GOOGLE FORM merge, cutoff
checkbox, deterministic IDs, preview with totals, batch commit, result screen,
rollback. Unit tests with a fixture containing `#REF!`, `"N/A"`, serial dates,
and the B1-timestamp header quirk.
✔ Done when: importing the real workbook shows Income 165,500 / Expenses
137,600 / Net 27,900; importing it a second time creates **zero** duplicates;
rollback returns totals to their pre-import values.

**Phase 4 — Ledger & account summary**
Ledger screen with filters/search/pagination/export; account summary table
with income share; pre-ledger history toggle.
✔ Done when: account totals match the spreadsheet `ACCOUNTS DASHBOARD`, and
filters + export agree with each other.

**Phase 5 — Dashboards & reports**
KPI cards, three charts, date presets (All Time default), Vehicle Logs screen,
Driver Report with print view.
✔ Done when: dashboard money totals equal ledger totals for the same filter,
and driver totals equal the sum of the underlying logs.

**Phase 6 — Hardening & handover**
Settings screens (rates + history, users, categories, vehicles), audit log for
rate changes/imports/deletes, PWA + offline indicator, full export/backup,
README, production build deployed to Firebase Hosting.
✔ Done when: changing the fuel price affects only new entries (old logs keep
their snapshot), a driver account cannot reach any admin/manager screen or
data, and the owner can export a full backup.

### Final acceptance checklist

- [ ] Import parity: 165,500 / 137,600 / 27,900, re-import = no duplicates
- [ ] One log per vehicle per day enforced; duplicate offers edit
- [ ] Odometer going backwards is blocked with a clear message
- [ ] Log + linked transaction always created/edited/deleted together
- [ ] Rate change does not alter historical calculations
- [ ] Repair/leave days show `—` for fuel/driver values, not 0 or errors
- [ ] Driver role: can submit entry + see own summary; cannot see ledger
- [ ] Sinhala labels correct on the driver form; language toggle works
- [ ] Works on a 360px phone screen; proof photo upload works
- [ ] Typecheck, lint, unit tests, rules tests, production build all pass

---

## 12. Defaults the Agent Must Not Ask About

Stack (§0), LKR + Asia/Colombo, default rates 15 / 60 / 414, cutoff checkbox
checked by default, All Time as the dashboard default range, soft deletes,
one log per vehicle per day, deterministic import IDs, email/password auth.
If something genuinely blocks progress (e.g. missing Firebase project access),
state the blocker, what was tried, and the exact step the owner must take —
then continue with everything that is not blocked.