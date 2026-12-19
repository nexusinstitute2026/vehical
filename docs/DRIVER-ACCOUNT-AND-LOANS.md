# Driver Account, flexible loans, and the three Home numbers

Owner guide for the Driver Account + Flexible Loans work (Phases 1–6,
branch `driver-account`, merged to `main` when complete). The design rule is
**one entry, correct everywhere**: there is no second manual ledger. Profit,
account cash, and money owed are three separate numbers and never hide each
other.

## The three Home numbers

- **Cash balance today** — real money in the accounts: each account's opening
  balance plus actual cash movement since that date. Until every account has
  an opening balance, Home honestly says **Cash movement** instead.
- **Business profit** — for the selected period: earned income minus running
  expenses minus loan interest. Loan money received and loan principal repaid
  are never profit or expense.
- **Money owed today** — loans remaining plus the Driver Account net
  (deposit held included), with links to Loans and Driver Account.

## Opening balances (enter once, carefully)

1. Download a full backup first (Settings → Backup).
2. For each account, enter the real balance **at the start of the chosen
   date, before that day's records** (Settings → Accounts). Records from that
   date onward are added automatically. If today's bank balance already
   includes today's rent, use tomorrow's date with today's closing balance,
   otherwise today is double-counted.

## Driver Account

- A repair the driver paid for: add the expense and choose **Who paid?
  Driver** (or Split). The expense counts once, account cash does not fall,
  and the amount becomes money owed to the driver.
- Daily rent can be **cash**, **deducted** from money owed to the driver,
  **not paid yet**, or split. Deducting more than is owed is blocked. Rent
  income is always the full rent; a deduction creates no extra expense.
- Security deposit: set the target in Settings → Vehicles, record money
  received on the Driver Account page. Deposit is cash held, never income.
  It can be returned, or applied to specific rent arrears / a damage expense.
- Settle in cash when you pay the driver back: cash falls, owed falls, no new
  expense.
- Opening amounts from before the app (deposit already held, repair money
  owed, rent arrears) are entered once as opening entries on the Driver
  Account page. Confirm amounts in writing before entering them.
- Drivers never see the Driver Account, deposit, or loans.

## Driver Profiles

Money follows the **person**, not only the vehicle. Each driver has one
profile, so a driver change on the same vehicle never mixes deposit, rent
arrears, or repair money between the old and new driver. Two vehicles keep
separate income accounts, and each deposit is identifiable by driver and
vehicle.

1. **Create the profile:** Settings → Drivers → Add driver (name, WhatsApp
   phone, optional notes, optional deposit target for this driver).
   Deactivate instead of deleting; history stays. Manager can read
   profiles; only admin creates/edits them, and the driver login cannot
   see them at all (so the deposit target stays private).
2. **Assign to the vehicle:** Settings → Vehicles → Current driver. New daily
   entries, deposits, and driver-paid repairs are stamped with that driver
   automatically. Admin/manager can change the driver on a single daily
   entry or expense when needed. The driver login still only enters the day;
   drivers never see profiles or the Driver Account.
3. **Deposit target:** the driver profile target wins when set; otherwise the
   vehicle target is used. If the target still sits on the vehicle,
   Settings → Drivers shows a one-click **Copy vehicle target** button.
4. **Deposit flow:** Driver Account page → select the driver (vehicle shown
   for context) → Add deposit. Return / apply / cash-settle from the same
   driver view; limits are checked against that driver only.
5. **Driver change:** create the new profile, set it as the vehicle's
   current driver. Old money stays under the old driver; new records belong
   to the new driver. Settle the old driver from their own Driver Account
   view.
6. **Old records:** records made before profiles have no driver. They still
   count in Home totals exactly once and appear under **Old records — no
   driver yet** on the Driver Account page. When you are sure whose they
   are, use **Assign old records to this driver** (admin only, count shown,
   confirmation required, audited). Nothing is assigned automatically.

## Flexible loans

- Each loan is **fixed installment**, **flexible** (small irregular payments,
  no due date), or **one-time** settle; interest per payment or none.
- **Money received from lender** is Borrowed, never income or profit. If the
  lender paid a workshop directly, record the repair as split with the
  loan-funded part instead — remaining stays correct and it is not a
  repayment.
- Remaining is always calculated (borrowed − paid before app − principal
  paid), never typed in. Overpayment is warned about and flagged in
  Check my data.

## Checks and reminders

Check my data flags, among others: deposit below target, rent unpaid over
7 days, deductions over what is owed, cash parts that do not add up, loan
overpaid, negative account cash, loan money not linked to a loan, and deposit
applied over its limit. Nothing is fixed automatically; each warning links to
the record and can be marked "This is correct".

Automatic reminders include deposit below target, old driver arrears, and a
flexible loan with no payment for 30 days. Flexible loans are never shown as
overdue, because they have no due date.

## Backup, reset, rollback

- Backup (Settings → Backup) includes `drivers` profiles,
  `driverAccountEntries`, accounts (with opening balances), and vehicles
  (with deposit targets and current driver). CSV exports append `driverId`
  (and `vehicleId` for transactions) columns.
- Remove old business data also removes driver-account entries, daily logs,
  and transactions; driver profiles are settings-like and are kept, like
  vehicles and accounts, so assignments survive a reset.
- Rollback: every phase is its own commit on `driver-account`; Driver
  Profiles is its own commit on `driver-profiles`. To roll back, deploy the
  previous commit from Windows; `driverId` / `currentDriverId` fields are
  optional, so older code ignores them and totals stay correct, but do not
  roll back Firestore rules below a version that understands fields already
  saved — take a backup first.

## Owner opening-data checklist

- [ ] Deposit target and amount actually held today
- [ ] Repair money currently owed to the driver
- [ ] Rent currently owed by the driver (not already pending days)
- [ ] Each loan: lender, amount, start date, fixed/flexible/one-time,
      interest yes/no, already repaid
- [ ] Real cash/bank balance per account on a chosen start date
- [ ] Backup downloaded before entering opening data
