# Editing the site

Everything below is in the admin panel: **Settings > Site content**. A save
is live on vergoltd.com straight away. Nothing needs deploying.

If you save something by mistake, open **History** and press **Revert** next
to it. If it says the thing has been changed again since, revert the newer
change first.

## Prices

**Rates** tab. Each rate is per person.

- To change a price, press **Edit**, type the new amount in pounds (19.50),
  and save. Every page, the quote calculator and Ops use it at once.
- The five rates marked "Used across the site" (standard, premium, themed
  hospitality, character performers, makeup) can have their amount changed
  but can't be hidden or deleted, because pages are built around them.
- **Add a rate** for a new role, such as Santa at £45 an hour. To show it in
  an FAQ answer or a seasonal promo line, write `{{RATE_SANTA}}` (the key in
  capitals). It reads "£45" on the site and follows any later change.
- Choose **Quote only** for a role you price per brief. It never shows on the
  site, or to anyone outside the admin.

The Premium on/off switch, the after-midnight uplift and the New Year's Eve
surcharge are on the **Settings** tab, under "Premium and surcharges".

## Contact details, terms and company details

**Settings** tab, one card each:

- **Contact details**: booking email, jobs email, phone (as shown, and in
  +44 form for the call links), WhatsApp link, Instagram.
- **Booking terms**: minimum hours, overrun blocks, when the New Year's Eve
  surcharge starts. The minimum hours and
  overrun blocks also change what Ops charges on bookings.
- **Company details**: company name, number, registered office.
- **Promises** and **Slogan**: the guarantee wording and the strapline.

The preview on the right shows the rate and guarantee blocks as they'll
read, before you save.

## Banners and seasonal pages

**Seasonal promos** tab. Each promo (Christmas) sets:

- when the top banner and the homepage section show (London dates, both
  days included), and when the item in the header shows if that differs;
- the banner text, the homepage heading, lines and button;
- the **dates line** on the event page, e.g. "Now booking 18–19
  December.";
- the day the **event page** stops selling this year. After that day the
  page stays up, so it keeps its place in Google, and says "Now booking
  Christmas 2027" with the enquiry form. Christmas is set to run to 31
  December because the page also sells New Year's Eve.

For next year, edit the promo's dates and dates line. The page switches back
on its own.

## Trying a change before it goes live

On **FAQs** and **Seasonal promos**, press **Save as draft** instead of
Publish. Nothing on the site changes. The item shows "Draft changes, not
live" with:

- **Preview**: opens the real page as it will look, with a gold "Not live"
  bar across the top. Only you see it, while logged in.
- **Publish**: puts it live.
- **Discard draft**: throws it away; the live version stays.

## Reviews, recent work, photos, FAQs

Their own tabs: add, edit, reorder with the arrows, untick **Published** to
hide something without deleting it. Photos need alt text (a description for
people who can't see the image); they're resized for the web on upload.

## If something looks wrong on the site

1. Check **History** for the last change, and **Revert** it.
2. If a page won't load at all, the site serves that page as it was built,
   ignoring the stored content, and logs the error. Tell whoever looks after
   the code; nothing you saved is lost.
3. A full rollback of a release is in `docs/site-rollout.md`.

## What a buyer sees where they decide (20 Dec 2026)

Nothing here is typed into a page; change the source and every page follows.

- **Reviews on /hire**: those ticked "Show on /hire" in Admin > Site content > Reviews, above the rates.
- **The one-line review** (homepage hero, /book, the service pages, Our work): the first sentence of the first
  homepage review, one with stars before one without, if it's 120 characters or fewer (`leadReview` in `src/site/view.ts`).
- **"What a night comes to"** under the rates: worked from the rate card by `exampleBooking` in
  `src/site/content.ts`. It names a team, never a guest count: teams by guest count are the planner's (docs/planner.md).
- **The running total on /book**: worked in the browser (`estimate` in `public/pages/js/book.js`) with the same
  sums as the planner. Set-up crew and cleaners are never in it; the page says they're quoted on top.
- **Security** is off the self-service pages (/book, the planner, the service pages, Birmingham, the homepage),
  23 Dec 2026. Old links and submissions still work, a specialist request goes through Something different, and the
  staff apply form still lists it. The live /terms wording is unchanged.
- **After any form is sent, and in the confirmation email**: the reply line is Admin > Site content > Settings, "Reply time".
- **The deposit** in the Terms, and the cancellation line on the Call Sheet: from the same settings as the rates.
- **Phones**: /hire, /birmingham and the service pages keep the page's button at the foot of the screen
  (`views/partials/book-bar.eta`).

No countdowns, "only 2 left" or invented numbers: they're banned practices in UK consumer law, and
`src/__tests__/buyerPages.test.ts` fails a page that uses them.

## Reviews

Admin > Site content > Reviews is the one list. Add a review once and tick the pages it suits:
private party, waiting and bar staff pages; kitchen porter, production catering, kitchen work and
regular staff pages; or every other page. A page with none ticked shows a general one. Most pages
quote the first sentence; the private parties page shows its reviews in full.

## Payment and cancellation

`BOOKING_TERMS` in `apps/api/src/config/pricing.ts` holds the deposit (25%), when the balance is
due (7 days before), the 24 hours after a reminder, and the cancellation scale (25% inside 14 days,
50% inside 7 days, 100% inside 48 hours). The wording on every page, the Terms, the Call Sheet,
/book, Ops quotes and the Ops Terms of Business are all built from it. It isn't in Admin > Site
content, because the sums use it too. Regular staffing stays on the terms agreed with the client.

To change them: edit `BOOKING_TERMS`, set `from` to the day it goes live ("Last updated" on /terms),
raise `TERMS_VERSION` in `src/site/termsVersion.ts` and add a migration that inserts the version,
as `20261227120000_terms_v10` does. Bookings already confirmed keep the terms of their day.

## Big bookings: deposit, balance and cancellation

`LARGE_BOOKINGS` in `apps/api/src/config/pricing.ts`: from a booking size (£2,000), 25% to book,
the balance 30 days before, and longer cancellation notice. It is **off** (`approved: false`), and
since 27 Dec 2026 `BOOKING_TERMS` covers every one-off event whatever its size. It stays off until
the owner's solicitor has read the wording. Turned on, it shows on /terms, with the rates on /hire
and the service pages, on the Call Sheet and in the /book total once an estimate reaches the size.
Then publish a new terms version (`npm run seed:terms`, after bumping the version in
`prisma/seed-terms.ts`).

## The living wage

The worker pay line on /work reads `{{NATIONAL_LIVING_WAGE}}`, which follows
`NATIONAL_LIVING_WAGE` in `pricing.ts` by date (£13.21 from 1 April 2027), as does the Ops pay
check. Add next year's rate there when it's announced. The two blog posts' 2026/27 cost tables
are typed and need updating by hand each April.

## Early booking, travel and baristas

- `EARLY_BOOKING` in `apps/api/src/config/pricing.ts`: weddings booked 6+ months ahead get 10% off
  waiting and bar staff. The line shows in the rates lists and the terms; the planner takes it off
  the estimate as its own line once the date qualifies. /book's total doesn't apply it.
- `SITE_TERMS.travel`: one line ("No travel charge in London. ..."), shown in the rates lists, the
  terms and the Call Sheet. Empty hides it.
- Baristas have a rate of their own (`baristaRate`, core rate `barista` in Admin > Site content).
