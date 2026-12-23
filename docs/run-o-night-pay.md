# Run O, piece 2: night pay for staff

Owner request, 22 December 2026. Rule: `STAFF_NIGHT_PAY` in `apps/api/src/config/pricing.ts`; worked out in `apps/api/src/ops/staffPay.ts` (`nightHoursOf`, `payBreakdown`).

## The rule

Hours after midnight pay 25% more on the worker's own rate for that shift (on New Year's Eve, the hours from 22:00 pay 50% more instead). Clients already pay the same 25% on the charge rate for those hours.

Example: a 20:00 to 01:00 shift at £16 pays 4 hours at £16 and 1 hour at £20, so £84. At £21 the client pays £110.25.

- **Which hours count.** The same hours the client's after-midnight charge uses in Ops: on a shift that runs past midnight, the hours after midnight. Once a shift has both a check-in and a check-out time, those times are used instead of the booked times.
- **Minimum hours.** The uplift never covers more hours than are paid. With a four-hour minimum, a two-hour shift from 23:00 to 01:00 pays 4 hours at the rate plus 2 hours of uplift.
- **Which shifts.** Only shifts dated from 22 December 2026. Earlier shifts keep the pay they were booked at.
- **Counted once.** Pay run, part payments, booking profit (wages and holiday pay), Hours and the Sheets feed all use the same figure.

## Where it shows

- **People > Pay run, the staff profile and People > Hours:** "incl. £4.00 night pay" under the shift's pay.
- **CSV exports:** Pay run's CSV has Night hours and Night pay columns. Hours' CSV has Night pay.
- **The worker:**
  - the app's shift screen has a "Night pay" line, and Estimated pay includes it;
  - the staff web pages say "including £x night pay";
  - the Assignment Details document says hours after midnight are paid 25% more, with the hourly figure;
  - early-pay estimates include it.
- **Ops booking profit:** the uplift is counted in wages.
- **Never public:** no public page or public config mentions it, and a test checks this.

## Will's answers, 23 December 2026

1. **When the night ends.** A shift ending at 07:00 counts all its hours after midnight, so Ops' rule stays for both client and staff. Early starts (e.g. 04:00 to 08:00) still count none: ask if they should.
2. **New Year's Eve: staff get more.** On a shift dated 31 December, the hours from 22:00 to the end pay the client's New Year's Eve percentage (50%) on the worker's own rate, instead of the 25%, never both. A 20:00 to 02:00 shift at £16 pays £96 plus 4 hours at +50%: £128.
3. **Shifts before 22 December** stay at their booked pay.
4. **Client-app bookings** show night pay in the worker's estimate too.
