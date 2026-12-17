# Import fixtures

## `LK-fleet-sample.xlsx`

**This workbook is fabricated sample data.** It is shaped like the real
`LK (PVT) LTD` Google Sheets export described in `docs/CONTRACTS.md` §6.3, but
the real workbook is private and was not available while building the importer.
Every value in it was invented by `scripts/make-fixture.mjs` so the engine can be
tested against the documented quirks and the dashboard totals quoted in the spec.

Regenerate with:

```bash
node scripts/make-fixture.mjs   # or: npm run fixture
```

### What is inside (9 sheets)

| Sheet | Rows | Purpose in the importer |
| --- | --- | --- |
| `KE0595 INCOME` | 1 header + 34 data rows (sheet rows 2–35) | One planned vehicle log per row, plus one linked rent-income transaction for every rent row inside the ledger window |
| `GOOGLE FORM` | 1 header + 4 answers | Merged onto matching logs by date; the answer for 2026-10-05 matches nothing → `unmatched_form` conflict |
| `EXPENSES` | 1 header + 6 rows | 6 ledger-included expense transactions |
| `OTHER INCOME` | 1 header + 1 row | LOAN 80,000 on 2026-11-26 → income transaction |
| `driver income` | 1 header + 8 rows | Validation only — compared with the app's calculation, nothing created |
| `ACCOUNTS`, `ACCOUNTS DASHBOARD`, `DASHBOARD`, `Driver Income & Fuel Dashboard` | — | Ignored; reported in `ignoredSheets` and never double-counted |

### Deliberate quirks

- `KE0595 INCOME!B1` holds a timestamp serial instead of the word `DATE`, so the
  column map falls back to fixed positions (`KE0595 INCOME`: B = date,
  C = rent collected, D = notes, E = proof link, G = odometer).
- Dates are mixed: Excel serials for rows 2–13, `DD/MM/YYYY` text for rows 14–22,
  ISO `YYYY-MM-DD` for rows 23–35.
- Rows 2–13 are the pre-ledger block (before `LEDGER_START_DATE = 2026-11-24`):
  12 rows at 7,500 with no linked transaction when the cutoff is on. They are
  still imported as vehicle-history logs.
- Rows 14–22 are ledger rent rows at 9,500 each (85,500 total).
- Rows 23–35 are repair days (2026-12-03 … 2026-12-15): rent 0, `#REF!`
  odometer in column G (sanitized to `null` with 13 warnings), status `repair_day`.
- `N/A` odometer on 2026-12-01 and a `" n"` note are treated as empty, not errors.
- 2026-11-28 has no odometer in `KE0595 INCOME`; the `GOOGLE FORM` answer supplies
  145,840, which keeps the odometer chain continuous.
- Expense amounts typed as text: `"12,500.00"` (Maintance → Maintenance) and
  `"LKR 3,000"` (Other Expence → Other Expense); `Fual` → Fuel.
- `driver income` matches the app's calculation for all 8 rows (0 mismatches).
- The very first odometer row has no earlier reading → `dayKm` stays `null` with
  a warning (14 warnings in total).

### Totals with cutoff ON (`matchLedgerStart: true`)

| Metric | Value |
| --- | --- |
| Income | 165,500 |
| Expenses | 137,600 |
| Net | 27,900 |
| Ledger transactions | 16 (9 linked rent + 6 expenses + 1 other income) |
| Expense records | 6 |
| Planned logs | 34 |
| Conflicts | 1 (`unmatched_form`, GOOGLE FORM row 5) |
| Warnings | 14 (13 `#REF!` odometers + 1 missing previous odometer) |

With cutoff OFF the 12 pre-ledger rows also get linked rent transactions:
28 transactions, income 255,500, net 117,900.

### If the real workbook differs

All sheet names, column positions and header aliases live in `COLUMN_MAP` at the
top of `src/features/import/engine/plan.ts`. Adjust the indices there (one place)
and re-run `npx vitest run`.
