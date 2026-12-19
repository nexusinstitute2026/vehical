# LK Fleet — Modular Entities, Rules Audit & Owner Guide

Written in Modular CRUD **Phase 6 prep**, then finalized after Phases 2–5
were integrated into branch `modular-crud` (2026-12-20). All phases are
built: Drivers `/drivers`, Vehicles `/vehicles`, Money accounts
`/money-accounts` (ledger renamed Ledger, route `/accounts` kept),
Categories `/categories`, CRUD audit + `docs/CRUD-MATRIX.md`, rules/backup
hardening. Sections below that describe the Phase 1 head are the audit
record; the final verification results are at the end of this file.

Baseline that must never change: Income LKR 165,500 / Expenses LKR 137,600 /
Net LKR 27,900.

---

## 1. Entity → collection → service → page map

Owner rule: every entity has its own separate collection, its own service
module, its own visible page with Add / Edit / status / Remove, its own
rules shape, and its own tests. References between entities are by ID only
(`vehicleId`, `driverId`, `accountId`, `loanId`, later `categoryId`).
Balances are always calculated from records, never stored.

| Entity | Collection | Service | Page (route) | Status at Phase 1 head |
|---|---|---|---|---|
| Driver profile | `drivers` | `src/services/drivers.ts` | Drivers `/drivers` (main menu, admin/manager) | **Done (Phase 1)**: add/edit/suspend/hide/remove, search/filter |
| Vehicle | `vehicles` | `src/services/catalog.ts` → split to `vehicles.ts` (**Phase 2**) | Settings → Vehicles today → `/vehicles` (**Phase 2**) | Create + toggle active + phone/deposit/driver edits only |
| Money account | `accounts` | `src/services/catalog.ts` → split to `accounts.ts` (**Phase 3**) | Settings → Accounts today → `/money-accounts` (**Phase 3**) | Create + toggle active + opening balance only. Note: `/accounts` today is the transaction **ledger**, not account master data |
| Category | — none yet → `categories` (**Phase 4**) | `settings.ts` repayment list + `SEED_CATEGORIES` + derived from transactions → `categories.ts` (**Phase 4**) | Settings → Categories | Derived list only; repayment list in `settings/repaymentCategories` |
| Daily log | `vehicleLogs` | `src/services/vehicleLogs.ts` | Daily Income `/daily` | Add/edit/delete (soft) |
| Transaction | `transactions` | `src/services/transactions.ts` | Expenses `/expenses`, Other income `/other-income`, Ledger `/accounts` | Add/edit/delete (soft); `category` is a name string (history-safe), `categoryId` optional from Phase 4 |
| Driver money entry | `driverAccountEntries` | `src/services/driverAccount.ts` | Driver Account `/driver-account` | Add/edit/delete (soft); deposit/settlement/opening/adjustment only |
| Loan | `loans` | `src/services/loans.ts` | Loans `/loans` | Add/edit/delete (soft), flexible repayments |
| Reminder | `reminders` | `src/services/reminders.ts` | Reminders `/reminders` | Add/edit/delete (soft), done/snooze |
| User / login role | `users` (doc ID = Firebase Auth UID) | `src/services/users.ts` | Settings → Users | Edit role/vehicle/active with lock-out guards; Auth accounts cannot be created/deleted from the client |
| Rates / preferences | `settings/fleetRates` (+ `rateHistory` subcollection), `settings/preferences` | `src/services/settings.ts` | Settings → Rates | Singleton config, not entities; edit only |
| Audit log | `auditLogs` | `src/services/audit.ts` (`writeAudit`) | Settings → Audit (view) | Append-only by design; no CRUD |
| Import batch | `importBatches` | `src/features/import/engine/commit.ts` | Settings → Import | View + rollback (soft) |
| Data check | `dataChecks` | `src/services/dataChecks.ts` | Check my data `/check-data` | Dismiss / mark month checked (soft undo) |

Relationships: Vehicle → money account, Vehicle → current driver.
Daily log → vehicle + driver + account + linked transaction.
Transaction → account + category name + optional vehicle/driver/loan.
Driver entry → driver + vehicle + account. Loan ← transactions
(repayments / proceeds / funding). Reminder → optional vehicle.
User → optional vehicle (driver login).

Common fields: `createdAt`, `updatedAt`, `createdBy`, `deletedAt`
(null/absent = live). Business dates are `YYYY-MM-DD` strings
(Asia/Colombo). Money is LKR numbers rounded to 2 decimals.

---

## 2. Status model

Every master entity carries an optional `status` plus the legacy boolean
`isActive`, always written in sync: **`isActive === (status === 'active')`**.
Old documents without `status` derive it from `isActive`
(`src/domain/entityStatus.ts`: `entityStatus()` / `driverStatus()`), so no
migration is needed. All pickers and filters must use those helpers, never
read `isActive` directly.

- Drivers: `active | suspended | hidden`
- Vehicles, money accounts, categories: `active | inactive | hidden`
  (vehicles/accounts get `status` in Phases 2/3, categories in Phase 4;
  at the Phase 1 head they only have `isActive`, and their list functions
  already filter `deletedAt` + active via `isEntityActive`.)

Rules enforce the sync where a shape exists (drivers today;
`vehicleShape`/`accountShape`/`categoryShape` must do the same in
Phases 2/3/4). A legacy driver with `isActive === false` and no `status`
reads as **suspended**.

### Picker rule

New-entry pickers show **active items only**, plus the currently selected
item (labelled with its status) when editing an old record. History,
reports, the ledger and all totals always include every status, so
suspending/hiding/deactivating never changes a total. A suspended, hidden
or removed driver with a balance still appears on Driver Account and in
Home money-owed, labelled with status — money never disappears.

---

## 3. Soft delete + remove guards

**Remove = soft delete only.** Removing sets `deletedAt`; the app never
calls `deleteDoc` anywhere (verified by grep over `src/` at the Phase 1
head — the only match is a comment). List functions filter `deletedAt`
client-side because old documents may lack the field.

**Remove is blocked when live history references the entity** (checked in
the service with `limit(1)` queries, not just in the UI). The owner is
offered Suspend / Deactivate / Hide instead:

- Driver: `vehicles.currentDriverId` (blocks until unassign is confirmed),
  `vehicleLogs.driverId`, `transactions.driverId`,
  `driverAccountEntries.driverId`. Suspend/hide of a driver assigned to an
  **active** vehicle also blocks until unassign is confirmed. (Phase 1,
  implemented in `drivers.ts`.)
- Vehicle (**Phase 2**): `vehicleLogs.vehicleId`, `transactions.vehicleId`,
  `driverAccountEntries.vehicleId`, `reminders.vehicleId`,
  `users.vehicleId`, `loans`.
- Money account (**Phase 3**): `vehicles.accountId`,
  `vehicleLogs.accountId`, `transactions.accountId`,
  `driverAccountEntries.accountId`, opening balance set.
- Category (**Phase 4**): transactions keep the category **name** as the
  history-safe field; renaming never rewrites past rows except through an
  explicit, audited merge with preview.

Financial records are never erased by removing a master entity.

---

## 4. Audit rule

Every create / edit / status change / remove writes `writeAudit`
(`actorUid`, `action`, `collection`, `docId`, `before`, `after`, `at`).
Remove and status changes appear in the Audit list. Audit failures are
logged but never break the business write that already succeeded.
`auditLogs` is append-only in rules (Phase 6 prep): no client update or
delete, not even for an admin.

---

## 5. Driver-login privacy

Roles come only from `users/{uid}.role` (`admin | manager | driver`); a
missing or deactivated profile fails closed. A **driver login**:

- sees only Add day / My earnings; never the Drivers, Vehicles, Money
  accounts or Categories management pages (route guards + nav);
- **cannot read `drivers` at all** (manager read / admin write), so deposit
  targets and other drivers' details are never visible;
- cannot read transactions, loans, reminders, data checks, driver account
  entries, import batches or audit logs;
- **can read `vehicles`, `accounts` and `settings`** — the entry forms need
  them — but cannot write any master entity;
- can only create/edit its own vehicle's daily log (12-hour window) and the
  single linked rent-income transaction in the same batch, with loan /
  funding / offset fields locked out by rules;
- can append only `vehicleLogs` audit entries attributed to itself.

Managers read/write business records and read driver profiles, but cannot
write master entities (drivers/vehicles/accounts/categories), rates, users
or import batches, and cannot set the reset marker (below). Only an admin
writes master entities and settings.

---

## 6. Firestore rules audit (Phase 1 head `dbd3ebf`)

Deny-by-default: anything not listed is denied by the catch-all
`match /{document=**}`. "Active" below means any signed-in user with an
active profile (admin, manager **or driver**).

| Collection | Read | Create / update | Hard delete at Phase 1 head | Shape function |
|---|---|---|---|---|
| `users` | own profile, or admin; list admin only | admin | **admin** → denied in Phase 6 prep | **missing** (see §7) |
| `vehicles` | active (incl. driver) | admin + `vehicleShape` (no `status` yet) | **admin** — Phase 2 must deny | `vehicleShape` |
| `drivers` | manager | admin + `driverProfileShape` (status/isActive sync) | denied for everyone ✔ | `driverProfileShape` |
| `accounts` | active (incl. driver) | admin, **no shape** | **admin** (via `allow write`) — Phase 3 must deny | **missing** → `accountShape` Phase 3 |
| `settings` + `rateHistory` | active | admin, no shape | **admin** (via `allow write`) → denied in Phase 6 prep | **missing** (see §7) |
| `vehicleLogs` | manager, or driver for own vehicle | manager, or driver (own log + paired rent txn, 12 h) + `logShape` | **admin** → denied in Phase 6 prep | `logShape` |
| `transactions` | manager | manager, or driver (only the linked rent income) + `txnShape` | **admin** → denied in Phase 6 prep | `txnShape` |
| `loans` | manager | manager + `loanShape` | **admin** → denied in Phase 6 prep | `loanShape` |
| `reminders` | manager | manager + `reminderShape` | **admin** → denied in Phase 6 prep | `reminderShape` |
| `dataChecks` | manager | manager + `dataCheckShape` | **admin** → denied in Phase 6 prep | `dataCheckShape` |
| `driverAccountEntries` | manager | manager + `driverEntryShape` | **admin** → denied in Phase 6 prep | `driverEntryShape` |
| `importBatches` | admin | admin, no shape | **admin** (via `allow write`) → denied in Phase 6 prep | **missing** (see §7) |
| `auditLogs` | admin | admin; manager appends own (not `data.reset`); active user appends own `vehicleLogs` entries | **admin update+delete** → denied in Phase 6 prep (append-only) | **missing** (actor/action checks only) |
| `categories` | — collection does not exist; catch-all denies everything | — | — | **missing** → `categoryShape` Phase 4 |

### What Phase 6 prep changed in rules (and why it is safe)

Client hard delete is now denied (`allow delete: if false`) on every
collection **no later phase owns**: `users`, `settings`, `rateHistory`,
`vehicleLogs`, `transactions`, `loans`, `reminders`, `dataChecks`,
`driverAccountEntries`, `importBatches`, and `auditLogs` (update too —
append-only). Vehicles (Phase 2) and accounts (Phase 3) were deliberately
**not** touched; their phases own `vehicleShape`/`accountShape` and must
flip delete to denied there. Categories (Phase 4) must be born with
delete denied.

Safety check before tightening — nothing in the app needs hard delete:

- No `deleteDoc` / batch delete anywhere in `src/`; every delete is a
  soft-delete update (`softDeleteVehicleLog`, `softDeleteTransaction`,
  `softDeleteLoan`, `softDeleteReminder`, `softDeleteDriverEntry`,
  data-check undo, driver remove).
- **Reset** ("Remove old business data") soft-deletes with
  `deletedAt` + `deletedBy` (the reset marker; rules require admin to set
  it) and marks committed `importBatches` `rolled_back` by update.
- **Import rollback** soft-deletes by update; **re-import resurrects**
  soft-deleted docs by update (`deletedAt: null, deletedBy: null`).
- Users are deactivated (`isActive: false`), never deleted; the Auth
  account cannot be deleted from the client anyway.
- Settings docs are overwritten, never deleted; deleting `fleetRates`
  would silently fall back to built-in default rates.
- A genuine mistake can still be removed by the project owner in the
  Firebase console, which bypasses client rules.

Rules-test cases were added for each denied delete (plus audit update);
the old "admin hard-deletes a vehicle log" case now expects denial.
**Rules tests were NOT run in the Muse VM (no Java)** — the owner runs
`npm run test:rules` on Windows before any rules deploy.

---

## 7. Missing shapes / known rules gaps (documented, not changed)

These need owner-visible decisions or belong to another phase, so Phase 6
prep documented instead of changing them:

1. **`accounts` has no shape at all** (`allow write: if isAdmin()`).
   Phase 3 adds `accountShape`: name 1..60, type allow-list
   (`vehicle|cash|loan|investment`), opening amount/date both-or-neither,
   `status`/`isActive` sync, delete denied, driver-login write denied.
2. **`vehicleShape` has no `status`** and vehicles still allow admin hard
   delete. Phase 2 extends the shape (`active|inactive|hidden` + sync)
   and denies delete.
3. **`categories` does not exist.** Phase 4 adds the collection +
   `categoryShape` (name, `normalizedName`, type, `isRepaymentCategory`,
   status sync), manager read / admin write / delete denied, driver login
   denied. Transaction rules must still accept any non-empty `category`
   name string.
4. **`users` has no shape**: an admin could write an unknown role or a
   driver profile without a vehicle. Service guards exist
   (`userGuards.ts`: no self role/active change, never remove the last
   active admin); a rules shape (role allow-list, `isActive` bool,
   `vehicleId` id-or-null) is a safe future tightening — Phase 5 owns the
   Users page, so coordinate there.
5. **`settings` has no shape**: an admin could write malformed rates.
   Zod validates in the app (`schemas.ts`); a rules shape per doc ID
   (`fleetRates` / `preferences` / `repaymentCategories`) is possible but
   Phase 4 changes the repayment-categories storage, so wait until then.
6. **`importBatches` and `auditLogs` have no shape.** Audit create already
   pins `actorUid` and allowed actions for non-admins; admin writes are
   unchecked. Low risk (admin-only), tighten only with tests.
7. Driver login can read **all** vehicles/accounts/settings docs
   (including other vehicles' driver phone numbers on `vehicles`).
   Entry forms need vehicle/account lists; narrowing this needs a
   per-vehicle read rule and UI checks — a product decision, not done here.

---

## 8. Backup & reset audit (Phase 1 head)

**Backup** (`src/features/settings/backup.ts`, Settings → Backup,
admin): JSON download with `exportedAt`, `exportedBy`, and now
`schemaVersion: 1` (Phase 6 prep; Phase 4 adds `categories` and bumps to
2). Collection keys are pinned by `backup.test.ts`
(`BACKUP_COLLECTION_KEYS`) so a master collection cannot silently drop
out. Contents at the Phase 1 head: accounts, vehicles, users,
transactions, vehicleLogs, loans, reminders, dataChecks,
driverAccountEntries, **drivers (including removed profiles, so a backup
never loses a balance owner)**, rates, rateHistory, repaymentCategories,
preferences, importBatches, auditLogs. CSV exports exist for transactions
and vehicle logs.

Known backup gaps (documented for the coordinator; fixing some belongs to
Phases 2–4):

- Soft-deleted business rows are **excluded** (list functions filter
  `deletedAt == null`), except drivers. A backup is a live-data snapshot,
  not a full forensic copy — say so in the UI if that ever matters.
- Removed vehicles/accounts are excluded (`deletedAt` filter in
  `catalog.ts`), unlike drivers. Phases 2/3 should include removed
  vehicles/accounts in backup the same way drivers are included.
- Caps: transactions 5,000, vehicle logs 2,000, audit logs most recent
  200, rate history 100. Fine today; revisit before selling to bigger
  fleets.
- `categories` is absent (does not exist yet) — Phase 4 must add it.
  Until then the repayment list is backed up as `repaymentCategories`.

**Reset** (`src/services/dataReset.ts`, "Remove old business data"):
soft-deletes exactly the six business collections — `vehicleLogs`,
`transactions`, `loans`, `reminders`, `dataChecks`,
`driverAccountEntries` — marks committed import batches `rolled_back`,
and writes a `data.reset` audit entry. It **keeps** drivers, vehicles,
accounts, categories, rates, users, settings and audit logs. The UI
requires a full backup download in the same session plus typing REMOVE;
re-running is idempotent. `backup.test.ts` and `dataReset.test.ts` pin:
drivers in backup, drivers/vehicles/accounts/categories not in
`RESET_COLLECTIONS`, and every reset collection present in the backup.

**i18n parity**: `src/lib/i18n/i18n.test.ts` already enforces exact
en/si key parity, non-empty values, and identical `{placeholder}`
variables. It passes at the Phase 1 head; every new label in Phases 2–5
must be added to both `en.ts` and `si.ts`.

---

## 9. Owner guide — managing Drivers, Vehicles, Money accounts, Categories

Plain-English guide. Sinhala words in brackets are the words the app
shows when the language is Sinhala. Drivers are live now; Vehicles, Money
accounts and Categories get their own pages in Phases 2–4 — the meanings
below are the same for all four.

### The five states

- **Active** (සක්‍රීය) — normal use. Appears in pickers when you add new
  records.
- **Suspended** (අත්හිටුවා ඇත) — drivers only. Temporarily blocked: cannot
  be assigned to a vehicle or picked for new entries. History and money
  owed stay visible. Use this when a driver stops working for a while.
- **Inactive / Deactivated** (අක්‍රීය) — vehicles, money accounts,
  categories. Not offered for new entries; old records and totals are
  unchanged. Use this for a sold vehicle or a closed bank account.
- **Hidden** (සඟවා ඇත) — left out of normal lists and pickers. Turn on
  "Show hidden" or the Hidden filter to find it again. Nothing is deleted.
- **Removed** (ඉවත් කර ඇත) — taken off the lists for good (soft delete).
  The records behind it are **never erased**, and money owed by/to a
  removed driver still shows in Driver Account and on Home.

### Drivers (රියදුරන්) — main menu

Add a driver with name, phone and an optional deposit target. Edit any
time; assigned vehicles show the new name/phone automatically. One driver
drives one active vehicle. To stop a driver: **Suspend** (අත්හිටුවා ඇත) or
**Hide** (සඟවා ඇත). If the driver is on an active vehicle, the app asks
you to unassign first. **Remove** (ඉවත් කිරීම) works only when the driver
has no history (no daily logs, money records or driver-account entries);
otherwise the app blocks it and tells you to suspend or hide instead, so
deposits, arrears and repair money never disappear. Reactivate/Unhide
brings a driver back. Only an admin can add or change drivers; a manager
can view; a driver login never sees this page or any driver profile.

### Vehicles (වාහන) — Phase 2 page

Add a vehicle by plate number (the plate is its ID and cannot be reused
to overwrite another vehicle), choose its income money account and its
current driver. Editing the income account affects new records only —
old logs keep the account they were saved with. When a vehicle is sold
or off the road, **Deactivate** or **Hide** it; history and totals stay.
**Remove** works only when the vehicle has no logs, money records,
entries, reminders or login linked to it.

### Money accounts (ගිණුම්) — Phase 3 page

These are where money sits (vehicle account, cash, loan, investment) —
not the Ledger page, which lists the money records themselves. Add an
account with a name and type. Changing the **type** changes how profit
is counted (loan/investment money received is "Borrowed", not earned),
so the app asks for confirmation and shows how many records use the
account. The **opening balance** is the real balance at the start of the
opening date, before that day's records; amount and date must be set
together, and editing it shows the cash change before you confirm.
Deactivate/Hide a closed account; Remove only works when nothing
references it and no opening balance is set.

### Categories (වර්ග) — Phase 4 page

Categories label income and expenses (Fuel, Maintenance, Finance Lolc…).
Add, rename, deactivate or hide them; old records keep the name they
were saved with, so renaming never changes past totals. Categories
marked as **loan repayment** categories affect true profit (only the
interest part counts as a business cost), so changing that mark shows a
preview of the impact first. Removing a category never deletes the
records that used it.

### Safety habits

- Prefer Suspend / Deactivate / Hide over Remove. Remove is only for
  mistakes with no history.
- Download a full backup (Settings → Backup) before big changes and
  before "Remove old business data". Backup includes drivers; reset
  keeps drivers, vehicles, accounts and categories.
- Every add/edit/status change/remove is written to the audit log.
- Home totals (income, expenses, net, money owed) must not change when
  you suspend, hide, deactivate or remove a master record. If they do,
  stop and report it.

---

## 10. Coordinator checklist — verify after integrating Phases 2–5

1. **Rules**: `vehicles` delete denied + `vehicleShape` status sync
   (Phase 2); `accountShape` exists + `accounts` delete denied (Phase 3);
   `categories` + `categoryShape`, manager read / admin write / delete
   denied / driver denied (Phase 4). No collection allows client hard
   delete anymore. Check Phase 4 migration does **not** need to delete
   `settings/repaymentCategories` (Phase 6 prep denies settings delete;
   keep the old doc as fallback or adjust deliberately). Check Phase 5
   did not add a delete-user flow (`users` delete is denied).
2. **Backup**: `categories` added to `BACKUP_COLLECTION_KEYS` +
   `FleetBackup` and `BACKUP_SCHEMA_VERSION` bumped to 2 (Phase 4);
   removed vehicles/accounts included like drivers (Phases 2/3);
   `backup.test.ts` updated and passing.
3. **Reset**: `RESET_COLLECTIONS` still exactly the six business
   collections; masters (drivers/vehicles/accounts/categories) kept.
4. **Pickers/status**: every picker uses `entityStatus`/`driverStatus`
   helpers (grep `isActive !== false`); suspended/hidden/removed driver
   balances still in Driver Account + Home money-owed; Home totals and
   the 165,500 / 137,600 / 27,900 baseline unchanged.
5. **Remove guards** for vehicles/accounts/categories implemented in the
   services with `limit(1)` checks + composite indexes deployed
   (`firestore:indexes`).
6. **i18n**: en/si parity test passing with all Phase 2–5 labels.
7. **Audit**: every Phase 2–5 create/edit/status/remove writes
   `writeAudit` with before/after.
8. **Driver login**: still only Add day / My earnings; denied on
   `drivers`/`categories` and all master writes; can still read
   vehicles/accounts for entry forms.
9. **Full verification on Windows**: `npm run test:rules` (needs Java;
   NOT run in the Muse VM), typecheck, lint, tests, build; deploy
   `hosting,firestore:rules,firestore:indexes` only after rules tests
   pass.

## Final verification (integration, 2026-12-20)

- Phases merged into `modular-crud` in order 2, 3, 4, 5, 6; typecheck,
  lint, tests and build run after each merge and at the end:
  **331 tests passed / 8 skipped** (emulator), lint 0, build OK.
- No collection allows client hard delete (`allow delete: if false`
  everywhere; auditLogs append-only).
- Backup schemaVersion 2, includes drivers/vehicles/accounts/categories
  including removed rows; reset keeps all masters.
- EN/SI i18n parity test passing. Baseline 165,500 / 137,600 / 27,900
  unchanged.
- `npm run test:rules` NOT run in the Muse VM (no Java) — owner runs it
  on Windows before deploying rules. Deploy must include
  `firestore:indexes` (remove-guard composite indexes).
- Remaining separate item: rates-by-date (Settings Fix Phase 2) is out of
  Modular CRUD scope and not built.
