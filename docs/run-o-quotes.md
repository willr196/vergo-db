# Run O piece 4: quote versions on an Ops booking

Ops > Bookings > a booking > **Quote**. Code: `apps/api/src/ops/quotes.ts`,
routes `src/routes/ops/quotes.ts`, client copy `/ops/print/quote/:id`
(`src/routes/ops/print.ts`), card `loadQuote` in `public/pages/js/admin-ops.js`.

## What it does

- **Issue v1, v2...** from the booking as it stands: each role for the booking's
  times at its charge rate, the minimum per person, the after-midnight uplift and
  the booking's agreed charges. The same calculation as the invoice
  (`ops/profit.ts`), so a fully staffed job invoices at the quoted figure.
  The total shows the 25% deposit and the balance after it (`depositFor`, worked
  once on the total, half up to the penny).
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

## Not done yet (needs Will)

The rest of the brief's piece 4 bills the actual night (section 10's £333.38),
and that rests on rules Ops doesn't have today:

- **Minimum per position, not per person.** Ops charges every person their own
  4-hour minimum, so a replacement (worker D) or someone who left early (B)
  each carries a minimum: about £396 for section 10's night instead of £333.38.
- **Extensions in started 30-minute blocks**, and a **credit for uncovered time**.

These change what clients are invoiced, so they wait for Will's decision.
