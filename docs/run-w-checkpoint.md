# Run W checkpoint: owner rates, 25% deposit (22 December 2026)

From `apps/api/VERGO-Joint-Build-Prompt.md` (Run W, public website only). Nothing
here is deployed, pushed or run against a live database by this run.

## Done

| What | Where |
|---|---|
| Chefs a flat £28/hr (was "from £28"), priced in the planner and on /book | `src/config/pricing.ts` (`chefFromRate`, name kept for older readers), `planner-rules.ts`, `views/pages/{hire,book,terms,service,our-work-category}.eta`, Christmas and New Year's Eve pages |
| Event supervisors £28/hr, a role of their own (event managers stay £32) | `PRICING.supervisorRate`, rate key `event_supervisor` (`src/site/rates.ts`), planner role `supervisor`, /hire, /book, terms |
| Deposit: 25% of the total, counting towards it (was £50) | `PRICING.depositPct`, `depositFor()` in `pricing.ts` and `quote-calc.js` (pence, half up, balance = total − deposit) |
| Call sheet: Estimated total / 25% deposit / Balance after deposit, "Your deposit goes towards the total." Deferred when anything is unpriced or the figure is a range | `public/pages/js/planner-engine.js` (`depositLines`), `planner.js`, `planner.css` |
| /book estimate: the same breakdown; deferred when a quoted role is in the team | `public/pages/js/book.js` |
| Enquiry text carries the deposit line for the team | `buildEnquiry` in `planner-engine.js` |
| Sent message: "Request received … We'll check availability and confirm the price in writing." | `planner.js` |
| A fully priced team is an "Estimated total" even while setup timing is "to confirm" (setup is never charged) | `planner-engine.js` |
| Terms of business v9 (seed only, not published) | `prisma/seed-terms.ts` |
| Rate card migration: adds `event_supervisor` (2800) and relabels `Event chefs (from)` to `Event chefs`, only where rows exist; safe to run twice (checked) | `prisma/migrations/20261222170000_supervisor_rate` |

Acceptance tests: `src/__tests__/ownerRates.test.ts` (£84/£104/£112/£112, £412,
£282, £210, £378, £504, £624, minimum, £110.25 after midnight, New Year's Eve,
browser = server calculator, deposit rounding £84/£378/£330.75, deferral,
no role becomes a waiter, public pages agree).

## Winning sources

`src/config/pricing.ts` defaults, overlaid by Admin > Site content > Rates (DB
`Rate` rows, `src/site/rates.ts`). Live rows on 22 Dec 2026: `event_chef` 2800,
`event_manager` 3200, `barista` 2200; `event_supervisor` has no row until the
migration runs, and its £28 default applies meanwhile.

## For Will to decide

1. Chefs: a flat £28/hr everywhere, as the brief's table says, or back to "from £28"?
2. Event supervisors at £28 alongside event managers at £32: right, or should one replace the other?
3. "Refundable": the old £50 deposit was refundable and the wording keeps that for the 25%. Confirm.
4. Payment terms now read "First booking paid upfront (the 25% deposit counts towards it), then invoices due within 14 days." (Admin > Site content > Terms to change).
5. Big-booking terms (`LARGE_BOOKINGS`, off): their 25% deposit is now the rule for every booking; the rest still waits for the solicitor.
6. Terms v9 is published by the migration 20261222180000_terms_v9 (production had served v1 since July: v2 to v8 were never published). Payment terms now say the deposit counts towards the first booking's upfront payment.

## Not done (left from Run W)

"Already have a brief?" shortcut (conflicts with the owner's 2 Dec rule of no
links under See my plan), the wider call-sheet layout pass, a 320/768px and
keyboard audit, and SEO checks. Runs O, S and X were not started.

## Rollback

Revert the commit. The migration only adds a row and renames a label; leaving
them does no harm (the old code ignores `event_supervisor`).
