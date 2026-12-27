# Run O piece 4: quote versions on an Ops booking

Ops > Bookings > a booking > **Quote**. Code: `apps/api/src/ops/quotes.ts`,
routes `src/routes/ops/quotes.ts`, client copy `/ops/print/quote/:id`
(`src/routes/ops/print.ts`), card `loadQuote` in `public/pages/js/admin-ops.js`.

## What it does

- **Issue v1, v2...** from the booking as it stands: each role for the booking's
  times at its charge rate, the minimum per person, the after-midnight uplift and
  the booking's agreed charges. The same calculation as the invoice
  (`ops/profit.ts`), so a fully staffed job invoices at the quoted figure.
  A one-off event shows the 25% deposit and the balance with its due date (`depositFor`,
  worked once on the total, half up to the penny; `paymentSchedule`). A repeating booking,
  or one with its own payment days, shows neither (`paymentPlanOf`).
- **Frozen when issued.** `OpsQuote.clientView` is what the client is shown;
  `OpsQuote.costing` is VERGO's private view of the same version. Editing the
  booking never changes an issued version: the card shows "Since vN: ..." in
  plain words (finish moved, people, rate, totals) and the next version needs a
  reason the client sees.
- **Client copy** (`/ops/print/quote/:id`): built from `clientView` only, so it
  can't show pay, costs or notes. Print or save as PDF and send it. There is no
  live signature service.
- **Record approval** against one exact version: who, how, the evidence, and a
  tick. A replaced, withdrawn or expired version can't be accepted; a double
  click records one approval. An accepted version stays in force until a newer
  version is accepted. Recording approval doesn't confirm the booking:
  availability is checked separately.
- **Today** lists a quote with no answer from two days before it expires to two
  weeks after.
- Issuing the first quote moves a Draft booking to Quoted. Every issue,
  approval and withdrawal is in the booking's history.

## Checked

- Unit (`src/__tests__/quotes.test.ts`): the brief's section 10 quote,
  3 × (4 × £21 + 1 × £26.25) = £330.75, deposit £82.69, balance £248.06; £84
  gives £21 and £63; costs never reach the client view; night pay counted once
  in the costing; the plain-words changes.
- Integration (`src/__integration__/quotes.test.ts`): frozen versions, a rate edit
  making v2, a replaced/withdrawn/expired version refused, two clicks one
  approval, the client copy free of pay and notes, Today.

## Billing the actual night

The actual night is billed by position (Will, 23 December 2026): see
[run-o-position-billing.md](run-o-position-billing.md). The brief's section 10 night is charged £333.38.
