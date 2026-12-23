# Billing by position

Will, 23 December 2026: **"bill per position"**. Code: `apps/api/src/ops/positionBilling.ts`,
used by `opsBookingProfit` (`src/ops/service.ts`) for the booking's revenue, the
invoice total fixed at invoicing, and Pay run / Today money figures. Config:
`POSITION_BILLING.from` in `src/config/pricing.ts`.

## The rule

A role for three waiters is three **positions**, each covering the booking's times.
The people who worked are packed into positions by their times, so someone who
replaces a worker who left fills that worker's position.

- Time someone was there, inside the booking's times and net of breaks, is charged
  at the shift's rate, with the after-midnight uplift on minutes after midnight.
- Time nobody covered is not charged. The booking page shows it as a credit.
- Time worked past the booking's finish is charged in **started 30-minute blocks**.
  The booking page shows it as an extension.
- The **minimum applies once per position**. When the booking's times are shorter
  than the minimum, the difference is added once, and only if someone worked it.
  A replacement never brings a second minimum.
- More people at once than the role asks for become extra positions, flagged on
  the booking page.
- Full precision until the booking's total, then rounded half up to the penny.
  Each position's figure is rounded so the positions add up to the total.

Staff pay doesn't change. Each worker is still paid for their own hours with their
own minimum (`ops/staffPay.ts`), and pay is never worked out from a client's charge.

Bookings dated **before 24 December 2026** keep the old rule (a minimum per
person), and an invoice keeps the total fixed when it was invoiced.

## Where it shows

- Ops > booking > Profit > **Charged by position**: each position, who covered it,
  time nobody covered (−£), extensions (+£), and any minimum padding.
- The Booking Confirmation and the quote's client copy state the rule.

## The brief's section 10 night

Three waiters, 20:00–01:00, £21, +25% after midnight:

- A works to 01:17;
- B leaves at 22:00;
- D covers from 22:30;
- C works the night.

Charged £333.375, rounded to **£333.38**, over 900 billed minutes. The 30 minutes
nobody covered are a −£10.50 credit, and A's 17 minutes over are one 30-minute block
at +£13.125. Under the old rule B and D each carried a minimum: about £396.
Tests: `src/__tests__/positionBilling.test.ts`,
`src/__integration__/positionBilling.test.ts`.

## Open: Terms of Business v9, clause 6.2

Clause 6.2 says charges are "for the hours actually worked by each Worker, subject to
any minimum hours in the Booking Confirmation". Charging an overrun in started
30-minute blocks charges for minutes nobody worked. The Booking Confirmation now
states the block rule, but clause 6.2 doesn't provide for rounding. That needs Will,
and the solicitor, before the block rule is relied on. Charging by position is
otherwise within the terms: one minimum per position charges less than clause 6.1's
"minimum … per Worker per shift".
