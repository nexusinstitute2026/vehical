# LK Fleet — CRUD Matrix (Modular CRUD Phase 5 audit)

Audited on branch `modular-p5` (from Phase 1 head `dbd3ebf`). Legend:
**✓** visible in the UI · **—** not applicable / intentionally absent ·
**soft** = soft delete (`deletedAt`, confirm dialog, audit entry; never hard delete).
Every create/edit/status/delete writes an audit entry. Search/filter never
changes totals; it only narrows what is shown.

| Page | Add | Edit | Delete | Status / lifecycle | Search / filter | Desktop | Mobile |
|---|---|---|---|---|---|---|---|
| Home (dashboard) | — (read-only summary; quick links to Add pages) | — | — | — | Period selector | ✓ | ✓ |
| Daily Income (`/daily`) | ✓ header + missing-day row | ✓ **per row (Phase 5; was Details-dialog only)** | ✓ **per row, soft + confirm (Phase 5)**; linked rent transaction soft-deleted in the same batch | Day status (received/pending/repair/leave) edited in the day form; Mark received shortcut on pending rows | ✓ search, status chips, vehicle, proof-missing, month | Table with row actions | Cards with Edit/Delete row |
| Expenses (`/expenses`) | ✓ header | ✓ per row | ✓ per row, soft + confirm | — | ✓ search, account, category, month, needs-interest deep link | Table | Cards |
| Other Income (`/other-income`) | ✓ header | ✓ per row | ✓ per row, soft + confirm | — | ✓ search, account, category, month | Table | Cards |
| Ledger (`/accounts`) | — (records are created on Expenses/Other Income/Daily) | ✓ per row (linked rent rows link to the Daily edit form instead — the rent transaction is owned by the day log) | ✓ per row, soft + confirm (linked rent rows: delete from Daily Income, which removes both) | — | ✓ search, account, category, month | Table | Cards |
| Driver Account (`/driver-account`) | ✓ deposit/return/opening/adjustment entry forms | ✓ manual entries per row; **derived rows (pending rent, rent offset, driver-paid repair) now have an "Edit source" link to the day log / expense (Phase 5)** | ✓ manual entries, soft + confirm; derived rows are removed by editing/deleting their source record | Driver selector includes suspended/hidden/removed drivers (labelled) so balances stay visible | Driver/vehicle selector | Statement list | Same list, wraps |
| Loans (`/loans`) | ✓ header + empty state | ✓ per card (incl. active checkbox) | ✓ per card, soft + confirm; linked payments stay in Expenses | ✓ **visible Deactivate/Reactivate per card (Phase 5; was form-checkbox only)**, audited; inactive loans leave the KPI totals and due reminders, payments/history unchanged | ✓ **search name/lender/category/notes + Active/Inactive filter (Phase 5)** | Cards (2-col) | Cards (1-col) |
| Reminders (`/reminders`) | ✓ header + empty state | ✓ per card | ✓ per card, soft + confirm | ✓ Done / Snooze / Unsnooze / Reopen per card; automatic reminders (loan due, old pending rent, missing day, deposit, driver owes) are derived and read-only with a link to the source page | ✓ **search title/notes/vehicle/type + section filter (Phase 5)**; KPI counts stay unfiltered | Cards (2-col) | Cards (1-col) |
| Drivers (`/drivers`, Phase 1) | ✓ header + empty state | ✓ per row/card | Remove = soft, blocked with history (suspend/hide offered) | ✓ Suspend/Reactivate, Hide/Unhide with confirms + assignment guard | ✓ search name/phone, status filter, Show hidden | Table | Cards |
| Check data (`/check-data`) | — (derived warnings) | — | — | ✓ mark warning "This is correct" / undo; mark month checked / undo | Month selector | ✓ | ✓ |
| Settings → Vehicles | ✓ | ✓ (phone, deposit target, driver assignment) | — (deactivate instead; full Vehicles page is Modular Phase 2) | ✓ active toggle | — | ✓ | ✓ |
| Settings → Money accounts | ✓ | ✓ (opening balance) | — (deactivate instead; full Money Accounts page is Modular Phase 3) | ✓ active toggle | — | ✓ | ✓ |
| Settings → Categories | ✓ (repayment list) | ✓ | ✓ remove from list | — | — | ✓ | ✓ (collection + page is Modular Phase 4) |
| Settings → Rates | — (single current rate set) | ✓ view + edit fuel efficiency, driver rate, fuel price, effective-from | — | — | History table (last 20 changes) visible | ✓ | ✓ (history scrolls sideways) |
| Settings → Users & roles | — **cannot create a login in the app** (Firebase Auth; stated plainly in the UI, Phase 5) | ✓ **display name (Phase 5)**, role, vehicle link | — **no delete user** (Auth account removal is Firebase Console only) | ✓ active toggle; guards: no self role/deactivate (controls disabled for yourself), never demote/deactivate the last active admin, **active driver login requires a vehicle (Phase 5)** — all enforced in the service, audited | — | ✓ | ✓ |
| Settings → Import | ✓ import batch | — | Rollback of an import batch (soft) | — | — | ✓ | ✓ |
| Settings → Backup & reset | Download backup | — | Reset business data (soft, backup-first gate, typed confirm; master data kept) | — | — | ✓ | ✓ |
| Settings → Audit log | — | — | — | — | — | **Intentionally read-only** | **Intentionally read-only** |
| Driver login: Add day / My earnings | ✓ own day entry | ✓ own entry (existing rules) | — | — | — | ✓ | ✓ (privacy unchanged: no other pages) |

## Intentionally read-only

- **Audit log** — append-only record of writes; no edit/delete by design.
- **Check data warnings** — derived from records; fix the source record, or
  mark the warning correct. Nothing is edited there.
- **Automatic reminders** — derived (loan due, pending rent, missing day,
  deposit below target, driver owes); act on the linked source page.
- **Home totals / KPI cards** — always calculated, never stored or edited.
- **Rate history** — append-only; edit the current rates to add a new entry.

## Remaining / out of scope for Phase 5

- **Rates by date** — editing a rate still applies the current rate set with
  an `effectiveFrom` date and a history entry; looking up/applying the rate
  that was in force on a past date (Settings-Fix Phase 2) is **not** done.
  Past day logs keep their saved snapshots, so totals do not move.
- Vehicles / Money accounts / Categories full CRUD pages are Modular
  Phases 2–4 (separate branches); Settings sections remain until then.
- Users: creating/deleting Firebase Auth logins and password resets cannot
  be done from the client app (Firebase Console / Auth email flows).
- No hard delete anywhere in the UI; removed records stay soft-deleted.
