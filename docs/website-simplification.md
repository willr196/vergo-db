# Website simplification and pricing (23 Dec 2026)

> Changed by the owner on 30 Dec 2026: the weddings and New Year's Eve pages are
> gone (both redirect), prices are off /hire and /birmingham (/book and /terms
> have them), kitchen porters are £19 at either service level, event supervisors
> £26. What follows is the record of the 23 Dec work.

The brief "VERGO | Website simplification and pricing", built on the local
branch `site-quick-fixes`. Nothing here has been pushed or deployed, no form
was sent to the live site, and the live database and site content are
untouched. The branch also carries the five quick fixes from earlier the same
day (guests asked before an empty plan, the drop-out line, no curtains on
/book, Event supervisors on the apply form), Will's answers to them, and the
security removal.

## 1. Audit (before the work)

| What | Where it lives | Finding |
| --- | --- | --- |
| Customer rates | `src/config/pricing.ts` `PRICING`, the only source | £21 standard, £22 barista, £26 Premium and cocktail, £28 chef and supervisor, £32 manager: as the brief asks |
| Rates in the browser | `/vergo-site-config.js`, built by `src/site/siteConfig.ts` | The same numbers |
| Rates on pages | `{{TOKENS}}` from `src/site/content.ts`, filled when the page is served | The same numbers |
| Overlays | Admin > Site content (`src/site/settings.ts`) can change Premium on or off, the uplifts, the minimum, the overrun block, the NYE hour, payment terms, cancellation and the "quoted" roles line. It can't change an hourly rate | **Live config checked 23 Dec: every rate agrees with pricing.ts, so nothing blocks a release.** The live "quoted" line reads "cleaners and security quoted per booking": see section 8 |
| Caches | Pages: `PUBLIC_HTML_CACHE_CONTROL`. The browser config is cached until the content changes | /book now holds back its estimate if the cached config's rates differ from the ones the page was drawn with |
| Routes | `/` (planner), `/book`, `/hire`, `/hire/<slug>` (servicePages.ts), `/message`, `/plan`, `/terms`; old URLs redirect in one hop (`LEGACY_REDIRECTS` in index.ts) | Unchanged. /hire stays as the Staff route |
| Pricing logic | `quoteShift` in pricing.ts and its browser copy in quote-calc.js, used by the planner and /book | Cocktail specialists were priced per role (£26 beside £21 waiters), which disagreed with the "one service level" rule. Now fixed, see section 4 |

Baseline screenshots of the live site: `before-home-390.png`, `before-home-1440.png`,
`before-book-390.png`, `before-book-1440.png` (section 7).

## 2. What changed

**Homepage**
- The first screen holds the h1 "Event and hospitality staff in London and
  Birmingham", the sentence, See my plan, and two plain links that work
  without JavaScript: "Already have a brief?" (/book) and "Need regular
  staff?" (the regular brief). Call and WhatsApp stay in the header.
- What we do is now three rows:
  - Staff, linking to /hire;
  - Events, opening the planner, with links to Weddings and Corporate events;
  - Regular staffing, opening the regular brief. The production-catering
    entry from Recent work sits under it.
- Below the rows, one line: "Planning something different? Tell us what you
  have in mind." It opens the planner's own custom event. Without
  JavaScript it opens a message.
- The closing section no longer repeats the regular-staff line. The
  Halloween card stays in Recent work.

**/book**
- The roles are in five groups:
  - Waiting and front of house;
  - Bar;
  - Kitchen;
  - Event leadership;
  - Other requirements.
- Each group is a `<details>`, so it opens without JavaScript. Several can
  be open at once. A closed group keeps its numbers, and its summary shows
  how many people are in it.
- Each role shows its hourly rate (taken from the config) and one line on
  what it does: ordinary bar against cocktails, supervisor against manager.
- The Bar group says the bar, stock and glasses are the client's. The
  Kitchen group says food, ingredients and equipment aren't included unless
  a written quote says so.
- New lines: Runners, Themed staff and a free-text "Something else". Every
  role without a set rate says "Quoted", never £0.
- The recap has three parts:
  - **You asked for**: each line with its price, or "Quoted";
  - **We suggest**: only from the planner's approved rule (an event manager
    from 100 guests at a wedding, corporate event or festival). It is added
    only when they press its button, never automatically;
  - **We confirm**.
- A quoted line turns the figure into "Known so far", and the deposit waits
  for the confirmed total.
- Validation opens the group that has the problem. Nothing typed is lost.
- "Help me choose" links to the planner.

**Regular staffing**
- `/message?context=Regular%20staff` is now a short brief. It asks for:
  - roles;
  - site or area;
  - hours a week;
  - how often;
  - days and shifts (or a pasted rota);
  - start date;
  - business name;
  - the best way to reach them;
  - anything else.
- It has no guests, dates, upload, account or weekly price.
- It arrives as one inbox message with its line breaks kept.
- After sending, the form is replaced by one success message ("We'll check
  availability and the commercial terms…"), so it can't be sent twice.
- Personal details are never put in the address.

**Weddings (/hire/weddings)**
- The examples lead with 30, 75 and 150 guests, each seated or as a
  buffet. At 30 guests the page says the team is the same either way.
- "250 guests or more?" goes to a message or a call. The 450 example is
  gone.
- The 75-guest price is set out line by line, with its deposit and what it
  assumes.
- The intro now says an event manager comes from 100 guests, which matches
  the teams shown. It used to promise one for every wedding.
- The early-booking discount is unchanged.

**Other pages**
- Security came off the self-service and marketing pages (/hire,
  /birmingham, the homepage, /book). The live Terms still mention it.
- Production catering, corporate events, bar, waiting, kitchen porters,
  Birmingham and the seasonal pages are otherwise unchanged.
- Sitemap dates moved only for pages whose visible content changed.

## 3. Prices and the one service level

- One service level for the whole booking (`bookingLevel` in pricing.ts and
  quote-calc.js):
  - Premium when the occasion is Premium (weddings);
  - Premium when the team includes a cocktail specialist.
- Chefs, supervisors, managers and baristas keep their own rate at either
  level. They never drop to £26.
- `PRICING.mixedTeamPricing` (off) switches on per-role pricing as a
  preview. Three waiters and a cocktail specialist for 6 hours cost £534
  with it on, and £624 at one level.
- Every case in the brief runs through the server, the browser and the
  Call Sheet (`websitePricing.test.ts`):

| Case | Total | Deposit | Balance |
| --- | --- | --- | --- |
| 1 waiter, 2 hours (4-hour minimum) | £84 | £21 | £63 |
| 3 waiters, 6 hours | £378 | £94.50 | £283.50 |
| 3 waiters + 1 bartender, 5 hours | £420 | £105 | £315 |
| Mixed preview: 3 waiters + 1 cocktail, 6 hours | £534 | £133.50 | £400.50 |
| 4 Premium, 6 hours | £624 | £156 | £468 |
| 1 waiter 20:00 to 01:00 (+25% after midnight) | £110.25 | £27.56 | £82.69 |
| 4 standard, NYE 18:00 to 01:00 (+50% from 22:00) | £714 | £178.50 | £535.50 |

**Worked quote (as /hire/weddings shows it):** 75 guests, seated, 15:00 to
23:00, Premium:

| Line | Amount |
| --- | --- |
| 5 waiting staff × 8 h × £26 | £1,040 |
| 2 bar staff × 8 h × £26 | £416 |
| 1 kitchen porter × 8 h × £26 | £208 |
| **Total** | **£1,664** |

The deposit is £416 and the balance £1,248. The deposit is 25%, rounded
once in pence and then subtracted.

## 4. Payment: the live default against the proposal

**Replaced on 27 Dec 2026** by `BOOKING_TERMS` (docs/editing-the-site.md, "Payment and cancellation").
The proposal and its `VERGO_PAYMENT_POLICY` switch are gone; what follows is the record.

The live Terms remain the default. The proposal shows only on a local
server started with `VERGO_PAYMENT_POLICY=proposed`. It never shows in
production, whatever that variable says (`paymentPolicy()` in pricing.ts).

| Place | Live now (default) | Proposed (for review) |
| --- | --- | --- |
| /book, /hire, the Call Sheet and the client app ("Payment:" line, `SITE_TERMS.paymentTerms`) | First booking paid upfront (the 25% deposit counts towards it), then invoices due within 14 days. | Private clients pay the 25% deposit to book and the other 75% before the event, on a date we agree in writing. Businesses pay a first booking in advance; after that, invoices on a credit account are due within 14 days. |
| /terms section 3 | …Your first booking is paid in advance once we have confirmed it; after that, invoices are payable within 14 days of the invoice date. | …Private clients pay in full before the event: the deposit is credited against the total, and the balance is due on the date we agree in writing. Business clients pay a first booking in advance; once we have opened a credit account for you, invoices are payable within 14 days of the invoice date. |
| Estimate deposit note (/book, the Call Sheet, the wedding example), **changed on this branch** | Your deposit goes towards the total. | Your deposit comes off the total. We'll check availability and confirm the details in writing. |
| /hire's rate list, "Deposit:" line | Deposit: 25% of the total, refundable, confirms your booking and goes towards the total. | Unchanged (it is the Terms' wording) |
| FAQs | None mention payment | No change |
| Ops quote (`src/ops/quotes.ts`) and Booking Confirmation (`routes/ops/print.ts`): Ops only, **not changed** | "Payment is required in advance of the event. Staff are supplied once payment has cleared." or "Invoice payable within N days of the invoice date." | Private: "A 25% deposit of £X confirms the booking. The balance of £Y is due on [agreed date], before the event." Credit account: unchanged. Would need a "private or business" field on the Ops booking |
| Customer email after a booking request | No payment wording | No change |

**Separate proposal, not built: a rate lock.** A wedding booked 6 or more
months ahead would keep the rates of the day it was confirmed, even if the
rate card rises before the date. It would sit beside `EARLY_BOOKING` in
pricing.ts and add one line to the Terms. It needs Will and the solicitor.

## 5. Preview it

```
cd apps/api
npm run build
# a throwaway database: never the dev or live one
docker exec vergo-test-db psql -U testuser -d vergo_test -c "CREATE DATABASE vergo_ui_test"
B=postgresql://testuser:testpass@localhost:5434/vergo_ui_test
DATABASE_URL=$B DIRECT_DATABASE_URL=$B npx prisma migrate deploy
PORT=4320 DATABASE_URL=$B DIRECT_DATABASE_URL=$B RESEND_API_KEY= ANTHROPIC_API_KEY= S3_BUCKET= node dist/src/index.js
# the payment proposal: add VERGO_PAYMENT_POLICY=proposed, then open /terms and /book
```

Open `/`, `/book`, `/message?context=Regular%20staff`, `/hire/weddings`
and `/hire`. `RESEND_API_KEY=` stops any email going out.

## 6. Checks run (23 Dec 2026)

- `npm run build`: clean.
- Unit tests: 525 passed, 0 failed.
- Integration tests: the whole suite in two shards on throwaway databases,
  189 tests.
  - Two staff-profile tests failed. They used "Supervisor" as a role the
    website doesn't offer; since Will's answer it is the Event supervisors
    box, which is what they now show. They were fixed (`e6fb664`) and pass.
  - Re-runs: the 6 page and quote files 36/36 (35 on the shared database,
    plus the supervisor test 3/3 on a fresh one), and the two staff files
    14/14.
- `npm run validate:pages` passed; `npm run validate:seo` passed 13/13.
- The mobile app is untouched, so its checks weren't run.
- Browser, against the local server and throwaway database:
  - Every price case above came out right on /book.
  - Cocktail → Premium redraws every standard rate to £26.
  - Chef and supervisor stay £28 at a wedding.
  - Cleaners and something else show "Quoted" and hold back the deposit.
  - The manager suggestion appears at 120 wedding guests and is added only
    by its button.
  - Groups keep their counts when closed.
  - A stale config shows "refresh", not a figure.
  - Validation opens the right group.
  - A double-clicked send saved one request, and so did the regular brief,
    with its line breaks kept.
  - "Planning something different?" opens the custom box.
- Widths 320, 390, 768 and 1440 on /, /book (groups open),
  /message?context=Regular%20staff, /hire/weddings, /hire,
  /hire/production-catering, /terms and /our-work: no sideways scroll, no
  script errors.
- Keyboard: Tab reaches each group, Enter opens it, Space closes it, the
  count boxes take keys, and focus is visible. Reduced motion stops the
  chevron's movement.

## 7. Screenshots

These are in the session scratchpad (`C:\Users\willr\AppData\Local\Temp\claude\s\547576205118\scratchpad\`):

- `before-*` / `after-*` home and book at 390 and 1440;
- `w-book-320-roles2.png`, `w-book-320-recap.png`, `w-book-390-collapsed.png`;
- `w-regular-390.png`, `w-regular-768.png`;
- `w-weddings-1440b.png`;
- `w-home-1440-services.png`.

## 8. Decided (Will, 23 Dec 2026)

- **Security comes off the "quoted" line.** The code default is now "Cleaners
  quoted per booking." The live line matches the old default word for word,
  so it should change when this deploys. If /hire still says security after
  a deploy, it's a saved override: change it in Admin > Site content > Terms.
- **"Recurring: 100+ staff hours a week" stays** under Regular staffing.
- **Baristas stay £22** at either level, Premium included.
- **Cocktail specialists make the whole booking Premium.** The one-level
  rule stands and `mixedTeamPricing` stays off.
- **The payment proposal, the Ops confirmation wording and the rate lock**
  wait for the solicitor; the live Terms stay as they are.
- Security is still on the staff apply form (the work side), and on
  /terms in its live wording.

## 9. Undo

- Each step is its own commit on `site-quick-fixes`.
- To leave it all out, don't merge the branch.
- To take one step back, `git revert <commit>`:

| Commit | Step |
| --- | --- |
| `7f97fee` | Homepage |
| `fc6d0c9` | /book, pricing and the regular brief |
| `66ab122` | Weddings and the payment preview |
| `e6fb664` | Staff tests |

- Flags:
  - per-role pricing: `PRICING.mixedTeamPricing = true`;
  - payment preview: `VERGO_PAYMENT_POLICY=proposed` (local only).
