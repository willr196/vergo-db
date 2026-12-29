# The planner and the Call Sheet

The homepage leads with one sentence: *I'm planning [a Christmas party] for [80]
guests on [Sat 19 Dec] in [London], and I need [the right team].* Pressing
**See my plan** turns it into the visitor's own **Call Sheet**: an editable,
shareable plan. **Send to VERGO** posts it to the existing enquiry endpoint, so
it lands in Admin > Inbox > Requests and the booking inbox like any other
enquiry, with the subject "Call sheet from the website".

The words in brackets are examples, never values: dimmer, with a dashed
outline, until chosen. Two follow the calendar (`plannerExamples` in
config/planner-rules.ts, `exampleDate` in the engine): the date is the first
Saturday at least three days from today in London, worked out again in the
browser so a cached page never shows a past one, and the occasion is "a
Christmas party" only while the Christmas promo's banner is live (otherwise
the first occasion with no season). Pressing See my plan with nothing chosen opens the first
picker ("Choose what you're planning") instead of an empty sheet
(`blankToOpen` in the engine). With no guest number and nobody on the team
yet (an event type alone, say), it opens the guest picker instead of a sheet
with no team and no price, keeping what was chosen. It asks every time (owner,
23 Dec 2026); "Not sure yet" in the picker is the way on without a number. It doesn't ask when a role that adds someone,
performers or a custom event was chosen; a shared /plan# link opens straight
onto the sheet. The header's **Book staff** goes straight to
/book for visitors who already know who they need.

The payment and cancellation lines on the sheet come from `BOOKING_TERMS`
(`config/pricing.ts`), as on /hire and /book. A complete estimate shows the total,
the deposit, the balance and the date it's due (`depositFor` and `paymentSchedule`
in `quote-calc.js` and `pricing.ts`). An event 7 days away or less shows "Full
amount due to confirm" instead; with no date, "Balance due 7 days before your event".

Every sum is `priceTeam` in `quote-calc.js`, which /book uses too, so the same
booking can't come to two totals.

Weddings are always Premium: no switch, and an old link that chose Standard opens at Premium.

The **curtains** (owner, 22 Dec 2026, in place of the iron gates) part onto the
sentence the first time a visit reaches the homepage (about three seconds; any
tap, key or scroll hurries them), and close and part again between See my plan
and the Call Sheet. /book shows its form straight away, with no curtains. They never play under
reduced motion, or for a link into a plan. To see the arrival again, open the
site in a new tab.

The opening is a headline and the booking ribbon (owner, 28 Dec 2026, in place
of the sentence): a royal blue band with folded tails holding five fields (your
event, guests, date, where, who you need) and See my plan. On a phone it hangs,
a row to a field. The Google rating and the plain facts sit under How it works; the
reviews and photos further down.

A Call Sheet is a plan, not a booking. Nothing is reserved, charged or promised
until VERGO confirms it in writing.

## Where things live

| What | File |
|---|---|
| Colours, fonts, type scale, palette presets | `apps/api/public/vergo-theme.css` |
| What each blank offers, the roles, the rules | `apps/api/src/config/planner-rules.ts` |
| Prices | `apps/api/src/config/pricing.ts` and Admin > Site content > Rates (never in the planner) |
| The logic: sheet, prices, share link, enquiry | `apps/api/public/pages/js/planner-engine.js` (tested by `src/__tests__/planner.test.ts`) |
| Drawing it, the curtains, sending | `apps/api/public/pages/js/planner.js` |
| The curtains: the drapes, and when they part on arrival (homepage only) | `apps/api/views/partials/curtains.eta`, `public/pages/js/palette.js`; drawing and timing in `public/pages/css/curtains.css` |
| The headline, the ribbon and its no-JavaScript form | `apps/api/views/partials/planner.eta` |
| The homepage, and `/plan` | `apps/api/views/pages/index.eta`, `views/pages/plan.eta` |
| Styles for both | `apps/api/public/pages/css/planner.css` |
| Rating, founder's years, reply time | Admin > Site content > Settings > "Slogan, reviews and homepage lines" |
| The rules as they stand, read-only | Admin > Site content > Planner |

The browser gets the options, roles and rules from `/vergo-site-config.js`,
which the server builds from `planner-rules.ts`. Nothing is copied into a script.

## Change the palette

The ribbon and the pickers it opens are royal blue with champagne gold; the
page, the curtains and the Call Sheet are green. The blues are the `--vg-royal*`
tokens in `vergo-theme.css`, applied under "the ribbon" in `planner.css`.

1. Try one first: add `?palette=mint` (or `ice`, or `emerald`) to any public URL.
   It lasts for the visit; `?palette=default` goes back. Search engines never
   see it: the canonical tag has no parameter.
2. To make one the default, copy its values from the `[data-palette="..."]`
   block in `vergo-theme.css` into `:root`.
3. To add a preset, copy a `[data-palette]` block, rename it, change the accent
   (`--vg-accent`, `--vg-accent-hover`, `--vg-accent-rgb`), and add the name to
   `PALETTES` in `public/pages/js/palette.js`.

Rules: the green stays; only the accent changes. The accent is never a large
background and never text on Paper (use `--vg-link-on-paper`). Never pink. The
accent doesn't change with the season.

## Team suggestions and the price range

**Will's decision (21 Dec 2026):** the planner suggests a team and a price range
from the guest count straight away. (From 1 Dec it suggested nothing and said
"VERGO to confirm".) Setup and breakdown times are still confirmed by VERGO.

Rules live in `PLANNER_RULES` in `src/config/planner-rules.ts`. `approved: false`
switches every suggestion off again.

- `ratios`: guests per member of staff, by occasion and role. `'*'` is any occasion
  without its own entry. `fromGuests` keeps a role off smaller events (an event
  manager is suggested from 100 guests). `null` or no entry suggests nobody.
- A guest band gives a range: 251 to 500 guests is the team for 251 up to the team
  for 500, priced at both ends. An exact number gives one team and one price.
- `seated` / `buffet` on a ratio: guests per person when the food is served that way, in place of
  `guestsPerStaff`, which is for the occasion's usual way (`style` on the occasion: weddings and
  dinner parties are seated, the rest a buffet). A rule with either makes the sheet ask "How is
  the food served?" and say which it assumed until they answer. "Drinks and canapés" uses `canapes`;
  with none set, that role shows as VERGO to confirm. "Not sure" sizes as seated, with a note.
  A buffet is one waiter per 20 guests (owner, 22 Dec 2026); drinks and canapés also 20, a guess
  the owner asked for.
- `typicalShift`: the hours priced until the visitor sets their own. The sheet says so.
- Each role on the sheet can have its own hours ("Different hours"): it's priced on them, and the
  rest on the team's.
- `level: 'premium'` on an occasion (weddings) starts it at Premium. The visitor can switch.
- Naming a need ("bar staff") suggests that role only. A team the visitor sets is never
  added to, and a suggestion they remove stays off.
- The example teams on /hire/weddings are worked by the same code
  (`src/site/exampleTeams.ts`), so changing a ratio or a rate changes them too.
- Run `npm test` in `apps/api` afterwards: `planner.test.ts` checks the rules' behaviour.

## Add an option to a blank

Add an entry to the list in `PLANNER_OPTIONS` (`planner-rules.ts`):

- `events`: `{ key, phrase, label }`. The phrase reads inside running text ("a
  garden party"), the label on the ribbon, on the sheet and in the enquiry ("Garden party").
- `guests`: bands, each with its `min` and `max`. No `max` is open-ended ("42+"). None is wider than
  100 guests below 500 (22 Dec 2026). A band no longer offered keeps its entry with `retired: true`,
  so old share links still open.
- `needs`: `{ key, phrase, label, roles, adds }`. `roles` are the role keys the
  visitor can count straight away. `adds` is the one role that choosing the
  need puts on the sheet as 1 ("you asked"): bar staff, waiting, a kitchen team
  (chefs). Null adds nothing ("the right team", "a mixed team", performers).
- `PLANNER_ROLES`: a new role. `pricing: 'standard'` prices it at the
  Standard or Premium rate, or at the role's own with `rateKey` (event managers,
  cocktail specialists); `'by_vergo'` reads "Priced by VERGO";
  `'assessment'` reads "We'll look at this with you".

Keys go into share links, so don't rename or remove one that may already be in
a link. An unknown key in an old link is simply dropped.

## Publish a "Recently on the Call Sheet" entry

Admin > Site content > Recent work > Add an item.

- **Title**: "Service, Area", e.g. "Corporate hospitality, Central London". The
  homepage shows it as `CORPORATE HOSPITALITY · CENTRAL LONDON`.
- **Detail**: one line on what we did, e.g. "Silver-service team for an
  evening launch reception."
- Published entries are the approved ones. No client names, venue names,
  private addresses, exact dates or staff names unless the client has said yes.
- The section and the "Our work" header link appear once **two or more**
  entries are published, and hide below that. Nothing is ever made up to fill it.

## Links that open the planner

A plain URL fills the blanks before the ribbon is drawn (planner.js stateFromQuery),
and is also what the no-JavaScript form sends: `/?event=wedding&guests=75&food=buffet&city=london&need=bar#plan`.
`event` takes an occasion key or `custom` (the homepage's "Planning something different?"),
`guests` a band key or an exact whole number up to the limit, `food` a style key
(seated, buffet, canapes, unsure). Anything else is ignored. The wedding page's
scenarios link to the encoded share link instead (site/exampleTeams.ts).

## The share link

`https://vergoltd.com/plan#v1.<base64url JSON>`

The part after `#` never reaches the server, and it holds only structured
choices:

| Key | Meaning |
|---|---|
| `e` | event key, or `custom` (the words stay private) |
| `g` | guest band key, or an exact number |
| `d` | `YYYY-MM-DD`, or `tbc` |
| `c` | city key (`london`, `birmingham`, `elsewhere`) |
| `n` | need key, or `custom` |
| `r` | roles: `[[key, count, 0 you asked / 1 suggested / 2 the need's own 1], ...]` |
| `x` | suggestions the visitor removed |
| `s`, `f` | call and finish, `HH:MM` |
| `l` | `p` Premium, `s` Standard; absent, the occasion's own |
| `m` | food: `s` seated, `b` buffet, `c` drinks and canapés, `u` not sure; absent, the occasion's usual |
| `h` | a role's own hours: `[[key, "HH:MM", "HH:MM"], ...]` |
| `o` | extras chosen |

Never in the link: free text of any kind, contact details, venue, dress code
or prices. A reopened link is priced again at today's rates and says so. A
link that can't be read opens a fresh planner with a note. When the format
has to change, add `v2` and keep reading `v1`.

The visitor's own notes are kept in `localStorage` (`vergo-plan-draft`) on
their device only, never with contact details. "Start again" clears them.

## Analytics

Only after cookie consent, through `gtag`: `planner_started`,
`planner_blank_changed` (the blank's name only), `plan_generated`
(standard/custom and the event key), `plan_edited`, `plan_link_copied`,
`plan_printed`, `plan_whatsapp`, `plan_sent`, `plan_send_failed`.
`page_location` never carries the `#` part, and no event carries free text,
contact details or the plan itself.
