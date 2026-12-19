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

- Backup (Settings → Backup) includes `driverAccountEntries`, accounts
  (with opening balances), and vehicles (with deposit targets).
- Remove old business data also removes driver-account entries; opening
  balances and deposit targets are settings and are kept.
- Rollback: every phase is its own commit on `driver-account`. To roll back,
  deploy the previous commit from Windows; data fields are optional, so older
  code ignores them, but do not roll back Firestore rules below a version
  that understands fields already saved — take a backup first.

## Owner opening-data checklist

- [ ] Deposit target and amount actually held today
- [ ] Repair money currently owed to the driver
- [ ] Rent currently owed by the driver (not already pending days)
- [ ] Each loan: lender, amount, start date, fixed/flexible/one-time,
      interest yes/no, already repaid
- [ ] Real cash/bank balance per account on a chosen start date
- [ ] Backup downloaded before entering opening data
