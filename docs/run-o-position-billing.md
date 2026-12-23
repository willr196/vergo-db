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

## Terms of Business v9, clause 6.2: to update

Will, 23 December 2026: **keep the 30-minute blocks.** Clause 6.2 says charges are
"for the hours actually worked by each Worker, subject to any minimum hours in the
Booking Confirmation". It doesn't provide for rounding an overrun up to a 30-minute
block, so the terms need updating through the solicitor. The live terms are not
changed by this work. Clause 6.1 also still describes a minimum "per Worker per
shift"; charging one per position charges less, so it's within the terms, but the
wording should match.

Draft for the solicitor (not in use):

> 6.1 The Charges are those in the Booking Confirmation. They may include: the hourly
> charge rate for each role; a minimum number of chargeable hours for each position
> booked; an overtime rate and when it applies; an uplift for hours worked after
> midnight; specialist rates; travel, expenses and any other agreed charges.
>
> 6.2 Charges are for the hours worked in each position booked, subject to any
> minimum hours in the Booking Confirmation, which apply once to each position. Where
> a Worker is replaced during a Shift, the replacement continues the same position
> and no further minimum applies. Time in the booked hours that no Worker covers is
> not charged. Time worked after the booked finish, at the Client's request or with
> its agreement, is charged in started periods of 30 minutes. VAT is added where
> applicable.

The new wording goes in as a new terms version (owner review, then the
solicitor), and clients accept it in the usual way. Until then the Booking
Confirmation states the block rule for each booking.
