# LK Fleet App — Engineering Contracts (v2)

Single source of truth for the build: `instruction .md` (§0–§12) — "LK (PVT) LTD — Fleet & Financial Manager".
This file records the shared types, domain functions, service contracts, security rules, and conventions.

- Repo: `c:\Users\WW\.openmausbot\workspaces\1addc807-a5a1-4004-aed4-897f3f37cffa\lk-fleet-app`
- Stack (fixed): Vite 8 + React 19 + TypeScript 7 + React Router 7 + Tailwind CSS 4 + Recharts 3, Firebase 13 (Auth, Cloud Firestore with persistent local cache, Storage, Hosting), SheetJS `xlsx`, Zod 4, Vitest 5, oxlint.
- Commands (run from the repo root):
  - `npm run typecheck` (`tsc -b`) — typecheck (`strict`, `noUnusedLocals`, `noUnusedParameters`)
  - `npm run lint` (`oxlint`) — lint
  - `npm test` (`vitest run`) — unit tests (`src/**/*.test.ts`)
  - `npm run test:rules` — Firebase Emulator security rules suite (`scripts/rules-test.mjs`)
  - `npm run build` (`tsc -b && vite build`) — production build
- Import alias: `@/` → `src/`.
- No mock/placeholder data in shipped screens. Seed data comes only from `scripts/seed.mjs` (emulator) and the import wizard.
- All user-facing text goes through `useI18n().t('key')`. New keys are appended to **both** `src/lib/i18n/en.ts` and `src/lib/i18n/si.ts` (`si` is typed `Record<MessageKey, string>`, so a missing Sinhala key fails typecheck). Never change existing key names.
- Money display: `formatLkr` / `formatAmount` / `formatLkrCompact` from `@/lib/format`. Never format money by hand. Inputs accept numbers; parse with `parseNumberInput`.
- Dates: business date is the `YYYY-MM-DD` string from `@/lib/dates` (`todayBusinessDate()`, `presetRange`, `formatBusinessDate`). Never derive a business date from a UTC timestamp.
- Every list screen: loading, empty, error states. Every destructive action: `ConfirmDialog`. Every form: Zod schema + field-level errors from `fieldErrors(error)`.

---

## 1. Data model (`src/types/models.ts`)

Collections: `users`, `vehicles`, `accounts`, `settings/fleetRates` (+ subcollection `rateHistory`), `settings/preferences`, `vehicleLogs`, `transactions`, `importBatches`, `auditLogs`.
Soft delete = `deletedAt` timestamp (null when live). All queries exclude `deletedAt != null`.

Key invariants (enforced by services + rules):
- `transactions` is the **only** source of money totals; only rows with `includeInAccountsLedger === true` count (`summarizeLedger`, `accountSummary`, `listLedgerTransactions`).
- A `vehicleLogs` doc with `vehicleRentLkr > 0 && includeInAccountsLedger` has **exactly one** linked income transaction: log `linkedTransactionId` ⇄ txn `linkedVehicleLogId`. Created/updated/soft-deleted in one batch by `saveVehicleLog` / `softDeleteVehicleLog`. When a linked transaction is retired (`>0 → 0`), `vehicleLogs` records `retiredTransactionId?: string | null` so a subsequent relink (`0 → >0`) resurrects the same transaction via `batch.update` (preserving `createdAt`/`createdBy`) without requiring drivers to read `transactions`. Linked txns cannot be edited/deleted directly (`AppError('linked_transaction')`).
- Vehicle/driver history (distance, petrol, driver economics) includes all logs regardless of the ledger cutoff.
- Each log stores `rateSnapshot`; rate changes never touch existing logs. New logs snapshot current `settings/fleetRates`.
- Imported ids are deterministic (`imp_ke0595_income_r14`, linked tx `imp_ke0595_income_r14_tx`, `imp_expenses_r3`, `imp_other_income_r2`) so re-import updates in place.
- Imported logs and transactions also stamp `lastImportedAt?: Timestamp | null` (preserving `importRef: { batchId, sheetName, rowIndex }`) so re-imports can detect records edited in the app since the last import without false positives on repeated imports.
- `AppPreferences` (`settings/preferences`): `{ defaultLanguage: 'en' | 'si', updatedAt: Timestamp | null, updatedBy: string }`.

---

## 2. Domain modules (pure, unit-tested — use these, never re-implement)

`src/domain/calc.ts`
- `DEFAULT_RATES = { fuelEfficiencyKmPerLiter: 15, driverRatePerKmLkr: 60, fuelPricePerLiterLkr: 414 }`
- `MAX_PLAUSIBLE_DAY_KM = 1000`
- `round2(n)`
- `calculateDriverEconomics(dayKm: number|null, vehicleRentLkr: number, rates?: RateSnapshot): DriverEconomics` — null dayKm ⇒ all four null.
- `resolveDayKm({ odometerReading, previousOdometerReading, manualDayKm? }): DayKmResolution`

`src/domain/ledger.ts`
- `summarizeLedger(txns) → { income, expenses, net, count }` (ledger-included only)
- `accountSummary(accounts, txns) → rows + Total row` (`accountId: '__total__'`), appends any unseen `accountId`s from `txns` (`type: 'cash'`, `name: accountId`) so `totalRow` always matches `summarizeLedger(txns)`, `incomeSharePct` guarded at 0
- `vehicleTotals(logs) → { daysRecorded, daysWorked, distanceKm, petrolLiters, driverIncome, fuelCost, driverRemain, vehicleRent }`
- `dailySeries(logs, txns, range) → DailyPoint[]` (money from ledger txns, km/petrol/economics from logs)
- `expenseByCategory(txns) → { category, amount }[]` sorted desc

`src/domain/schemas.ts` — `vehicleLogInputSchema` (`VehicleLogInput`), `transactionInputSchema` (`TransactionInput`), `ratesInputSchema`, `accountInputSchema`, `vehicleInputSchema`, `parseNumberInput`, `fieldErrors`.

`src/domain/normalize.ts` — `normalizeCategory`, `normalizeAccountId`, `normalizePlate`.

`src/lib/dates.ts` — `todayBusinessDate`, `presetRange(preset, today)`, `type DatePreset = 'today'|'week'|'month'|'all'|'custom'`, `DateRange { from: string|null; to: string|null }`, `addDays`, `formatBusinessDate(bd, locale, opts)`, `isBusinessDate`, `endOfMonth`, `startOfMonth`, `startOfWeek`, `parseSheetDate`.
`src/lib/format.ts` — `formatLkr`, `formatAmount`, `formatLkrCompact`, `formatNumber`, `formatKm`, `formatLiters`, `formatPercent`, `formatSignedLkr`.
`src/lib/errors.ts` — `AppError` with `.code` (`permission | network | duplicate_log | not_found | invalid | odometer_lower | odometer_missing_previous | odometer_invalid | implausible_distance | linked_transaction | unknown`), `.details`; `toAppError`.
`src/lib/i18n/index.tsx` — `useI18n(): { lang, locale, setLang, t }`.

---

## 3. Services & Features (Firestore access — screens never call `firebase/firestore` directly)

`src/services/catalog.ts`
- `watchAccounts(cb, onError)`, `listAccounts(includeInactive?)`, `createAccount({ id, name, type, actorUid })`, `setAccountActive(id, isActive)`
- `watchVehicles(cb, onError)`, `listVehicles(includeInactive?)`, `createVehicle({ plateNumber, accountId, driverName, actorUid })`, `setVehicleActive(id, isActive)`

`src/services/settings.ts`
- `watchRates(cb, onError)`, `getRates(): Promise<FleetRates>`, `saveRates(RatesInput, actorUid)`, `listRateHistory(max?)`
- `getPreferences(): Promise<AppPreferences>`, `watchPreferences(onChange, onError?)`, `savePreferences(defaultLanguage: 'en' | 'si', actorUid: string): Promise<void>`

`src/services/users.ts`
- `fetchProfile(uid)`, `watchProfile(uid, onChange, onError?)`, `listUsers()`, `updateUserRole(uid, role)`, `updateUserFlags(uid, { role?, isActive?, displayName?, vehicleId? })`

`src/services/vehicleLogs.ts`
- `findLogForDate(vehicleId, businessDate): Promise<VehicleLog|null>` (uses `getDocsFromServer` when online with cache fallback; uses cached `getDocs` immediately offline)
- `getPreviousOdometer(vehicleId, businessDate, excludeLogId?): Promise<number|null>`
- `getVehicleLog(id)`
- `saveVehicleLog(input: VehicleLogInput & { id?: string }, actor: { uid, allowManual }, options?: { confirmImplausible?: boolean }) → Promise<SaveVehicleLogResult>`
  - `SaveVehicleLogResult`: `{ logId, transactionId: string|null, recalculated: { logId, businessDate }|null, queuedOffline?: boolean }`
  - Enforces duplicate check on edit when `vehicleId` or `businessDate` changes; resurrects soft-deleted `${logId}_tx` via `batch.update` on relink to preserve `createdAt`/`createdBy`; recomputes next active odometer-based log in ascending `businessDate` order (skipping `repair_day`/null-odometer gaps, permission-safe for drivers) and old `(vehicleId, businessDate)` on moves; when offline, enqueues in local cache and returns `queuedOffline: true` without blocking on server ack.
  - throws `AppError`: `duplicate_log` (details.existingId), `odometer_lower`, `odometer_missing_previous`, `odometer_invalid`, `implausible_distance` (details.dayKm), `invalid`, `not_found`
- `softDeleteVehicleLog(logId, actorUid)`
- `listVehicleLogs(range, vehicleId?, max?)` — live logs, newest first
- `listLogsForVehicle(vehicleId, range, max?)` — live logs for one vehicle

`src/services/transactions.ts`
- `listTransactionsPage(filters: TransactionFilters, cursor?: QueryDocumentSnapshot|null, pageSize=50) → { rows, lastDoc, hasMore }` with `TransactionFilters { from, to, accountId, type, category, includePreLedger }` — cursor pagination, newest first.
- `listLedgerTransactions(range, max?)` — all ledger-included txns in range (for totals/dashboard/summary).
- `listTransactionsInRange(range, max?)` — all live txns in range including pre-ledger (export/logs).
- `listUsedCategories(max?: number): Promise<{ income: string[]; expense: string[] }>`
- `getTransaction(id)`, `createTransaction(input, actorUid) → id`, `updateTransaction(id, input, actorUid)`, `softDeleteTransaction(id, actorUid)` — linked txns throw `linked_transaction`.

`src/services/storage.ts`
- `validateProofFile(file): 'type'|'size'|null`, `uploadProof(file, uid, onProgress?) → { url, path }` (path `proofs/{uid}/{yyyy}/{mm}/{uuid}.{ext}`, compresses large images while preserving exact MIME type & extension for un-reencoded PNG/WebP/JPEG/PDF files), `MAX_PROOF_BYTES`.
- Proof field rule: store `proofUrl` + `proofStoragePath` (null when the user pasted an external URL).

`src/services/audit.ts` — `writeAudit(...)`, `listRecentAudit(max?)`.

`src/features/import/engine/plan.ts` & `commit.ts`
- `ExistingIndex`: `{ logIds: Set<string>; transactionIds: Set<string>; editedLogIds?: Set<string>; editedTransactionIds?: Set<string> }`
- `ImportPlan` includes `overwriteEditedCount: number`.
- `previewImport`, `commitImport` (stamps `lastImportedAt`), `rollbackImport`, `listImportBatches`.
- Handles both fixture and real Google Sheet layouts (`INDEX` columns, `DAY  KM` fallback on `KE0595 INCOME`, `driver income` `DAY  KM` + `total remain for driver` disambiguation, `(null, null)` `#REF!` matching, zero-rent `status` rules, `GOOGLE FORM` warnings, trailing blank/index-only suppression, `summarizeLedger` totals parity).

`src/features/settings/backup.ts`
- `buildBackup(uid)`, `downloadBackup(backup)`
- `transactionsToCsv(rows)`, `vehicleLogsToCsv(rows)`, `downloadTransactionsCsv()`, `downloadVehicleLogsCsv()` (UTF-8 BOM CSV with raw numbers).

`src/app/AuthProvider.tsx` — `useAuth()` gives `{ status, firebaseUser, profile, signOut }`; `useProfile()` returns the signed-in `AppUser` (non-null behind the shell). `profile.role` ∈ `admin|manager|driver`, `profile.vehicleId` for drivers.

---

## 4. Security Rules & Indexes (`firestore.rules`, `storage.rules`, `firestore.indexes.json`)

- `users/{uid}`: `get` own or active admin; `list`/`write` active admin only. `isActive()` (`isActive == true`, defaulting `true` if absent) is enforced inside `role()`.
- `vehicles`, `accounts`, `settings/{docId}` (`fleetRates`, `preferences`), `settings/fleetRates/rateHistory`: `read` active signed-in users; `write` admin only.
- `vehicleLogs`: `read` admin/manager, or active driver for own `vehicleId`. Driver `create`/`update` requires own `vehicleId`, `createdBy == uid`, `source == 'app'`, `deletedAt == null`, `includeInAccountsLedger == true`, `createdAt == request.time` (create) / immutable `createdAt` and `accountId` (update), and atomic pairing (`vehicleRentLkr > 0` ⇒ `linkedTransactionId == logId + '_tx'` + `existsAfter`/`getAfter` check on `transactions/$(logId + '_tx')`, else `linkedTransactionId == null`, plus retiring any previously linked transaction in the same batch when unlinking). Driver `update` is further bounded to live docs (`resource.data.deletedAt == null`) within `< createdAt + 12h` with immutable `vehicleId`/`createdBy`/`source`. Hard delete admin only.
- `transactions`: `read` admin/manager only; driver write only for paired rent income create/update/retire within the atomic batch. Hard delete admin only.
- `importBatches`: admin only.
- `auditLogs`: `read` admin only; `create` admin, manager (`actorUid == uid`), or active signed-in user for own `vehicleLogs` (`vehicleLog.create`, `vehicleLog.update`, `vehicleLog.recalculate`); `update`/`delete` admin only.
- `storage.rules`: `proofs/{userId}/{allPaths=**}` — read signed-in; write owner `< 5 MB`, `image/(jpeg|png|webp)` or `application/pdf`; delete owner only.
- `firestore.indexes.json`: includes all single-, 2-way, and 3-way filter composite indexes on `transactions` (both with and without `includeInAccountsLedger`) plus `vehicleLogs`, `auditLogs`, `users`, `accounts`, `vehicles`.
