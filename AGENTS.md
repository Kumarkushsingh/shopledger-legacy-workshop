# ShopLedger engineering instructions

## Project

ShopLedger v0.8.4 is an internal retail and wholesale billing, inventory, and customer Khata (credit ledger) app. It provides order placement/cancellation, settlements, printable GST invoices, and reconciliation reports.

The stack is Node.js with CommonJS, Express 4 and body-parser, plus plain HTML/CSS/JavaScript using XMLHttpRequest. Persistence is synchronous whole-file JSON in `data/db.json`; there is no database engine or frontend build step.

## Repository map

- `server.js`: JSON middleware, static assets, four `/api` routers, printable `/orders/:id/invoice`, and guarded server startup.
- `public/index.html`, `public/css/style.css`, `public/js/app.js`: POS, order history, customer Khata, inventory/GST audit, shared dashboard, browser state and API calls.
- `routes/products.js`: product catalog/filtering and active coupons.
- `routes/orders.js`: order list/detail, placement orchestration and cancellation.
- `routes/customers.js`: customer balances and settlements.
- `routes/reports.js`: dashboard, GST reconciliation, pricing preview and key-protected export.
- `lib/orders.js`: order IDs, records, lookup/filtering and cancellation effects.
- `lib/inventory.js`: sellable stock, checks, deductions, release and summaries.
- `lib/ledger.js`: customer balances, credit limits, Khata charges/reversals and settlements.
- `lib/pricing.js`: checkout subtotal, coupon allocation and post-discount GST totals.
- `lib/tax.js`: item/HSN rates, fallback GST and CGST/SGST splitting.
- `lib/coupons.js`: code normalization, validation, discounts and active coupon listing.
- `lib/invoice.js`: shared pricing mapped to the existing invoice interface and printable HTML rendering.
- `lib/reports.js`: dashboard aggregation and stored-order versus invoice reconciliation.
- `lib/dates.js`: DD/MM/YYYY dates, date-key normalization and fiscal years.
- `lib/store.js`: synchronous JSON reads/writes, structure defaults and bounded audit history.
- `config.js`: shop identity, port, admin key, tax slabs, coupons and inventory defaults.
- `data/db.json`: persisted products, customers, orders, settlements, audit log and ID counters.
- `docs/architecture.svg`, `docs/architecture-overview.svg`: detailed and compact source-verified diagrams of the pre-fix architecture captured during CP2.

`invoice.computeInvoiceFigures()` now delegates calculations to `pricing.computeTotals()`, preserving the existing invoice return fields, row fields, and `render()` interface. Checkout and invoices share GST, discount, coupon eligibility, cap, and rounding rules.

Historical limitation: invoices recalculate using current tax and coupon configuration. Stored orders do not snapshot all calculation rules, so later GST or coupon changes can cause historical reconciliation discrepancies.

## Commands

- `npm install`: install the declared dependencies; may create/update `package-lock.json` and `node_modules/`.
- `npm start`: run `node server.js`; port is `PORT` or 3000. Live write requests can mutate `data/db.json`.
- `node --test`: run all 30 automated tests across `tests/invoice.characterization.test.js`, `tests/invoice.regression.test.js`, and `tests/invoice.compatibility.test.js` using Node's built-in test runner.
- `npm test`: currently a placeholder that prints "Error: no test specified" and exits with status 1; it does not run tests.

## Mandatory engineering rules

- Write characterization tests before changing existing behavior.
- Write failing regression tests before implementing bug fixes.
- Change only the production module relevant to the selected ticket. Keep test changes focused on that ticket.
- Prefer the smallest correct fix; preserve public interfaces and unrelated behavior.
- Tests must use synthetic in-memory fixtures. Never read or modify `data/db.json` in tests; never call real `store.read()` or `store.write()` from tests.
- Add no dependencies; use Node's built-in test runner and assertion library.
- Do not commit `package-lock.json`, `node_modules/`, or modified database records.
- Run all tests with `node --test` and review the complete diff and Git status before committing. Do not treat the placeholder `npm test` as validation.
- Do not commit, push, or merge without explicit permission.
