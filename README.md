# LK (PVT) LTD — Fleet & Financial Manager

Web app that replaces the LK (PVT) LTD Google Sheets workbook: daily vehicle rental income and mileage, driver & fuel economics, expenses/loans/investments, a unified accounts ledger with dashboards, a one-time spreadsheet import wizard, and bilingual English / Sinhala UI. Mobile-first and installable as a PWA.

- **Stack:** Vite + React + TypeScript, React Router, Tailwind CSS, Recharts, Firebase (Auth, Cloud Firestore, Storage, Hosting), SheetJS (`xlsx`), Zod, Vitest.
- **Business timezone:** Asia/Colombo (+05:30). Every record stores `businessDate` (`YYYY-MM-DD`) plus server timestamps.
- **Money:** LKR, stored as numbers rounded to 2 decimals, displayed as `LKR 165,500.00`.
- **Roles:** `admin` (owner), `manager`, `driver`.

## Quick start (local, with the Firebase Emulator Suite)

Prerequisites: Node 20+ (built on Node 24), Java 17+ on `PATH` or `JAVA_HOME` (the Firestore emulator needs it), and `npx` (Firebase CLI is invoked through `npx --yes firebase-tools`, no global install needed).

```powershell
npm install
Copy-Item .env.example .env
# In .env set dummy Firebase values (any non-empty strings work with the emulators), e.g.:
#   VITE_FIREBASE_API_KEY=demo-key
#   VITE_FIREBASE_AUTH_DOMAIN=demo-lk-fleet.firebaseapp.com
#   VITE_FIREBASE_PROJECT_ID=demo-lk-fleet
#   VITE_FIREBASE_STORAGE_BUCKET=demo-lk-fleet.appspot.com
#   VITE_FIREBASE_MESSAGING_SENDER_ID=0
#   VITE_FIREBASE_APP_ID=1:0:web:demo
#   VITE_USE_EMULATORS=true

npm run emulators      # terminal 1: Auth 9099, Firestore 8080, Storage 9199, UI http://127.0.0.1:4000
npm run seed           # terminal 2 (once the emulator is up): default accounts, vehicle, rates, users
npm run dev            # terminal 2 continues: http://localhost:5173
```

`npm run seed` creates these emulator-only logins and prints them again at the end:

| Role | Email | Password |
| --- | --- | --- |
| Admin (owner) | `admin@lkfleet.local` | `Admin#12345` |
| Manager | `manager@lkfleet.local` | `Manager#12345` |
| Driver (vehicle KE0595) | `driver@lkfleet.local` | `Driver#12345` |

The seed script refuses to run unless emulator mode is on, so it can never write to production.

### Workbook import & sample fixture

The importer (`src/features/import/engine/parse.ts` and `plan.ts`) resolves columns by header aliases (supporting both `fixtures/LK-fleet-sample.xlsx` and the real LK (PVT) LTD Google Sheets layout with leading `INDEX` columns, `DAY  KM` fallback when `ODOMETER` is blank, 11-column `driver income` validation, and legacy Sinhala/typo headers such as `catagory`, `මුදල (ammount)`, and `මනු කියැවීම(Odomeeter)`).

`npm run fixture` generates `fixtures/LK-fleet-sample.xlsx`: fabricated sample rows shaped like the workbook (B1 timestamp header quirk, Excel serial dates, `#REF!` in odometer rows 23–35, `"N/A"` / `" n"` cells, `Maintance` typo, pre-ledger rows before `2026-11-24`, validate-only `driver income` sheet, and ignored dashboard tabs). With the cutoff checkbox on, importing it yields Income **LKR 165,500**, Expenses **LKR 137,600**, Net **LKR 27,900** across 6 expense records, plus `LOAN` other income of LKR 80,000 on `2026-11-26`.

## Production setup (real Firebase project)

1. Create the Firebase project (Blaze plan is required for Storage; Firestore + Auth work on Spark), enable **Email/Password** sign-in, create a Firestore database and a Storage bucket.
2. Register a Web app and copy its config into `.env` (never commit `.env`; only `.env.example` is committed). Leave `VITE_USE_EMULATORS` empty.
3. Deploy rules, indexes and hosting: `npx --yes firebase-tools login`, `npx --yes firebase-tools use <project-id>`, `npm run build`, `npx --yes firebase-tools deploy --only firestore:rules,firestore:indexes,storage,hosting`.
4. **Create the first admin (one-time, by hand — never by client code):** in Firebase console → Authentication → Users → Add user (email + password, e.g. the owner's). Copy the new user's UID. In Firestore → Data create document `users/{uid}` with fields `email` (string), `displayName` (string), `role: "admin"`, `vehicleId: null`, `isActive: true`. Sign in to the app with that email/password. From then on the admin manages other users' roles in Settings → Users & roles (new users still sign in once and are told their account is not set up until the admin assigns a role).
5. Seed the catalogue: Settings → Accounts/Vehicles, or create `accounts/KE0595`, `accounts/LOAN`, `accounts/INVESTMENTS`, `vehicles/KE0595` and `settings/fleetRates` by hand in the console. Then run the import wizard as admin.

> `firebase.json` in this repo points at the `demo-lk-fleet` project id for emulator use. Run `firebase use <your-project-id>` (which writes `.firebaserc`) before deploying to a real project.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run build` | Typecheck (`tsc -b`) + production build to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | `tsc -b` only |
| `npm run lint` | oxlint |
| `npm test` | Vitest unit tests (calc, ledger, dates, sanitization, import planning) |
| `npm run emulators` | Firebase Emulator Suite (auth, firestore, storage) |
| `npm run seed` | Seed emulator data + demo users |
| `npm run fixture` | Regenerate `fixtures/LK-fleet-sample.xlsx` |
| `npm run test:rules` | Run the security-rules test suite inside `firebase emulators:exec` |

## Project layout

```
firestore.rules / storage.rules / firestore.indexes.json / firebase.json   security + emulator config
scripts/        seed.mjs, make-fixture.mjs, rules-test.mjs
fixtures/       LK-fleet-sample.xlsx (fabricated sample workbook)
src/
  app/          App routes, role guards, auth provider, shell (nav, language toggle, offline pill)
  lib/          firebase init, i18n dictionaries (en, si), dates (Asia/Colombo), money formatting, errors
  domain/       calc.ts (single driver-economics formula), ledger.ts (totals/summary/series), schemas.ts (Zod), normalize.ts
  services/     Firestore/Auth/Storage access: vehicleLogs (atomic log+linked transaction), transactions, settings, catalog, users, storage, audit
  features/     auth, dashboard, entry, logs, ledger, transactions, driver, import (+ engine), settings
  components/   shared UI kit (cards, KPIs, states, confirm dialog, proof input, date filter)
  types/        data model
docs/CONTRACTS.md  engineering contracts, formulas, ownership, screen specs
```

## Core rules the code enforces

- **No double counting.** `vehicleLogs` is the operational record; `transactions` is the only source of money totals. A log with rent > 0 and `includeInAccountsLedger` creates exactly one linked income transaction, written/edited/soft-deleted in the same Firestore batch (`src/services/vehicleLogs.ts`). Money totals everywhere count only `includeInAccountsLedger === true` transactions (`summarizeLedger`, `accountSummary`); vehicle/driver history counts all logs.
- **Ledger cutoff.** Import wizard checkbox (on by default): KE0595 income before 2026-11-24 is kept as vehicle history with `includeInAccountsLedger: false`. The ledger has a "Show pre-ledger history" toggle that marks those rows as excluded from totals.
- **Driver economics.** One pure function (`calculateDriverEconomics`): petrol = km ÷ efficiency; gross = km × driver rate; fuel cost = petrol × fuel price; remain = gross − (fuel cost + rent). Unknown distance ⇒ nulls shown as `—`, never 0/NaN. Negative remain is kept and shown in red with a minus sign.
- **Rate snapshots.** Each log stores the rates used. Changing rates in Settings appends to `settings/fleetRates/rateHistory` and never recalculates old logs. Imported rows snapshot defaults 15 km/L / LKR 60 per km / LKR 414 per L.
- **Odometer validation.** Previous reading = latest earlier live log with a non-null odometer. A lower reading is blocked; no previous reading requires a manual day KM (admin/manager only, with a required note); a jump over 1,000 km needs confirmation. Editing an odometer recalculates the next affected log (and its linked transaction) with that log's own rate snapshot and reports which record changed.
- **One active log per vehicle per business date.** UI offers to edit the existing log; the service also rejects a duplicate; the Firestore rules allow writes only through the validated shape.
- **Import idempotency.** Deterministic document ids (`imp_ke0595_income_r14`, linked `…_r14_tx`, `imp_expenses_r3`, `imp_other_income_r2`) mean re-importing the same workbook updates in place. Batches are recorded in `importBatches` and can be rolled back (soft-delete of the batch's records).
- **Soft deletes.** Everything carries `deletedAt`; queries exclude soft-deleted rows. Hard delete is admin-only (not exposed in the MVP UI).
- **Security.** `firestore.rules` / `storage.rules` deny by default and authorize by `users/{uid}.role`. Drivers: create/read only their own vehicle's logs, create the linked income transaction in the same batch, can only touch a submission within the submission window; no read access to transactions, settings, or other users. Managers: logs + transactions; no users/rates/import/hard delete. Admin: everything. Rules validate document shape.
- **Offline.** Firestore persistent cache (multi-tab) keeps the driver form usable offline; the shell shows an offline pill; Firestore replays queued writes on reconnect and the one-log-per-day check is re-evaluated on the server.

## Testing

- `npm test` — pure unit tests: calculation engine (incl. worked example 150 km + LKR 3,000 rent → 10 L / 9,000 / 4,140 / 1,860), ledger parity (165,500 / 137,600 / 27,900), unseen-account summary parity, i18n `en` vs `si` key/placeholder parity, Zod schemas, `Asia/Colombo` dates, CSV export formatting, and import planning against both `fixtures/LK-fleet-sample.xlsx` and the real Google Sheet layout.
- `npm run test:rules` — starts the emulators and runs `scripts/rules-test.mjs`: unauthenticated denied everywhere; active-user checks; driver cannot read the ledger or another vehicle's logs, cannot change role, cannot write another vehicle's log; driver creates own log + linked transaction atomically; manager cannot change rates/users or hard-delete; admin allowed; invalid shapes rejected. Requires Java 17+ on `PATH` (on Windows, if Java is only installed with Android Studio's JBR, prepend it first: `$env:PATH = "C:\Program Files\Android\Android Studio\jbr\bin;$env:PATH"; npm run test:rules`).
- Emulator import smoke test (`src/features/import/commit.emulator.test.ts`):
  ```powershell
  npx --yes firebase-tools@14 emulators:exec --only auth,firestore --project demo-lk-fleet "cmd /c set LK_EMULATOR_SMOKE=1&& npx vitest run src/features/import/commit.emulator.test.ts"
  ```
- Manual end-to-end check against the emulator: sign in as each role, create/edit/delete a daily entry and confirm the ledger moves with it, import the fixture twice (second time zero duplicates), roll back, compare dashboard and ledger totals, change rates and confirm old logs keep their snapshot, print the driver report, view at 360 px.

## Deployment (Firebase Hosting)

```powershell
npm run build
npx --yes firebase-tools deploy --only hosting,firestore:rules,firestore:indexes,storage
```

`firebase.json` publishes `dist/` with an SPA rewrite to `/index.html`. The PWA manifest, icons and service worker live in `public/` and are copied into `dist/`.

## Known limitations / future work

- Aggregate summary documents via a scheduled function are intentionally not built; dashboards and summaries read date-bounded Firestore queries (capped at 5,000 transactions / 2,000 logs per range), which is ample for the current workbook volume.
- Ledger text search filters the currently loaded page (Firestore has no full-text search).
- Admin hard-delete (including proof files owned by other users) is not exposed in the MVP UI; soft delete is used everywhere. Storage delete rules are owner-only, so an admin hard-delete feature would need custom claims or a Cloud Function.
- Direct Google Sheets API sync, custom claims, and summary rollups are later-phase items and not built.
- `xlsx` (SheetJS) 0.18.5 from npm is used for parsing; if the project later requires SheetJS's patched CDN builds, swap the dependency source without touching the engine API.

## Driver Account, Driver Profiles, flexible loans, Home three numbers

See [docs/DRIVER-ACCOUNT-AND-LOANS.md](docs/DRIVER-ACCOUNT-AND-LOANS.md) for the owner guide: who-paid expenses, rent cash/deduct/pending, security deposit, flexible loans, opening-balance semantics, checks/reminders, backup/reset, rollback, and the opening-data checklist.

**Driver Profiles:** `drivers` collection (name, phone, optional notes, optional per-driver deposit target, `isActive`); `vehicles.currentDriverId` assigns the current driver (legacy `driverName`/`driverPhone` kept as display fallback and synced on assignment). New `driverAccountEntries`, `vehicleLogs`, and driver-paid expense `transactions` are stamped with `driverId` (transactions also `vehicleId`), so deposit/arrears/repair-owed and offset/settlement ceilings are per driver. Records without `driverId` are legacy vehicle-scoped: they count once in Home totals and can be bulk-assigned to a profile from the Driver Account page (preview + confirm, audited, never automatic). Effective deposit target = profile target if set, else vehicle target. Driver role cannot read/write profiles or the Driver Account. Backup includes `drivers`; reset keeps profiles (settings-like) and removes business entries.
