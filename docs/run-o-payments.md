# Run O, piece 1: payments in and out

Owner request, 22 December 2026 ("All of Run O, in order"). Code: `apps/api/src/ops/payments.ts`.

## What it does

Two separate records. Neither ever changes the other.

**Money in: "Record client payment"** (Ops > a booking > Invoice and client payments)
- Record a deposit, a part payment or the remaining balance: amount, date received, method, optional reference, and a tick confirming the money is actually in. An invoice sent or a quote accepted is not a payment.
- The card shows the total, what has been received, and what is outstanding.
  - Before invoicing, the total is the booking's charges so far. Invoicing fixes the invoice total.
  - Until anything arrives, the card shows the 25% deposit as a suggestion only. It never reduces what is owed.
- "Paid in full" appears only once an invoiced booking is covered. A booking paid upfront in full becomes paid the moment it is invoiced.
- Paying more than is owed asks for confirmation and is flagged "Overpaid: review".
- Corrections and refunds use **Reverse**: a linked entry with a reason. Nothing is edited or deleted.

**Money out: "Mark employee paid"** (People > Pay run, one button per person; also from a person's profile)
- Record what was already paid to one person: amount, date, method and reference, with a tick confirming it has gone. Recording it doesn't send anything.
- Less than is owed is a part payment. It pays the oldest shift first, and the rest stays owed. Pay run and the profile show "£30.00 paid, £48.00 owed".
- "Mark ticked shifts paid" still pays several people in full. It records one payment per person.
- Each person's profile lists their payments. **Reverse** a mistake with a reason, and the shifts it paid show as owed again. On People > Hours, undoing a shift's payment reverses that payment if it paid only that shift.

**For both**
- Every entry keeps who recorded it and when.
- A double click or a resend records once.
- If the amounts changed while the screen was open, the save is refused with "reload and check".

**Permissions** (Settings > Admin users > "Can record")
- Two separate switches: client payments and staff pay. Both are on for existing admins.
- Only someone who holds a permission can change it for others.
- An admin without an account behind their session can't record either.

## Older records

Bookings and shifts marked paid before today keep their mark, with no amount: nothing is guessed. Such a booking says "Paid (amount not recorded)" and takes no new payments. The Google Sheets feed still sets paid dates on shifts as before.

## Not done in this piece (decisions for Will)

1. **Net pay.** VERGO holds pay before tax and deductions, not net. The dialog says so: check the figure against payroll before recording.
2. **Pending transfer.** There are two stages so far: timesheet approved (owed) and payment recorded (paid). There is no "approved for payment, transfer pending" stage in between. Add it if payroll needs it.
3. **VAT.** The invoice total is the booking's charges with no VAT added. If invoices carry VAT, record what actually arrived; the difference shows as an overpayment to review.
4. **The deposit is a suggestion.** Nothing makes a deposit compulsory before a booking is confirmed.

## Next pieces

Night pay for staff, then the Admin Today view, then the booking demo, quote previews and costing.
