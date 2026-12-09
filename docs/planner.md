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
(`blankToOpen` in the engine). The header's **Book staff** goes straight to
/book for visitors who already know who they need.

The payment line on the sheet is `SITE_TERMS.paymentTerms` (Admin > Site
content > Terms), the same value that /hire's rate block and /book show as
"Payment: ...". The rate block's deposit line comes from `PRICING.depositGBP`.

A Call Sheet is a plan, not a booking. Nothing is reserved, charged or promised
until VERGO confirms it in writing.

## Where things live

| What | File |
|---|---|
| Colours, fonts, type scale, palette presets | `apps/api/public/vergo-theme.css` |
| What each blank offers, the roles, the rules | `apps/api/src/config/planner-rules.ts` |
| Prices | `apps/api/src/config/pricing.ts` and Admin > Site content > Rates (never in the planner) |
| The logic: sheet, prices, share link, enquiry | `apps/api/public/pages/js/planner-engine.js` (tested by `src/__tests__/planner.test.ts`) |
| Drawing it, the curtain, sending | `apps/api/public/pages/js/planner.js` |
| The sentence and its no-JavaScript form | `apps/api/views/partials/planner.eta` |
| The homepage, and `/plan` | `apps/api/views/pages/index.eta`, `views/pages/plan.eta` |
| Styles for both | `apps/api/public/pages/css/planner.css` |
| Rating, founder's years, reply time | Admin > Site content > Settings > "Slogan, reviews and homepage lines" |
| The rules as they stand, read-only | Admin > Site content > Planner |

The browser gets the options, roles and rules from `/vergo-site-config.js`,
which the server builds from `planner-rules.ts`. Nothing is copied into a script.

## Change the palette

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

## Add a planner rule

**Will's decision (1 Dec 2026):** team sizes and setup times are worked out for
each booking, by role, so there are no fixed ratios and `approved` stays
`false`. Every sheet says "VERGO to confirm" and the team is sized in the reply.
After sending, the sheet says "We'll reply as soon as we can, usually within two
hours" (Admin > Site content > Settings, "Reply time"). The rest of this
section is for if that changes.

Rules live in `PLANNER_RULES` in `src/config/planner-rules.ts`. While
`approved` is `false` (the launch state), the planner suggests **no** staff
numbers: team size, setup and breakdown read "VERGO to confirm".

```ts
export const PLANNER_RULES: PlannerRules = {
  approved: true,                    // only once the numbers are checked
  version: 1,
  ratios: {
    '*':       { waiting: { guestsPerStaff: 15 }, bar: { guestsPerStaff: 40 } }, // every event
    wedding:   { waiting: { guestsPerStaff: 10 } },                               // weddings only
  },
  setupMinutesBeforeStart: 30,
  breakdownMinutesAfterEnd: 30,
  extras: [{ key: 'glassware', label: 'Glassware', type: 'on_request', rateKey: null }],
  notIncluded: ['Food and drink', 'Venue', 'Equipment hire'],
};
```

- Ratios are used only when the visitor asks for "the right team" or "a mixed
  team". A team the visitor sets themselves is never added to.
- A guest band works from its lower bound: 51 to 100 guests counts as 51.
- `null` means no rule yet, which reads "VERGO to confirm".
- An extra appears only if it's listed here. `rateKey: null` reads "Priced on request".
- Run `npm test` in `apps/api` afterwards: `planner.test.ts` checks the rules' behaviour.

## Add an option to a blank

Add an entry to the list in `PLANNER_OPTIONS` (`planner-rules.ts`):

- `events`: `{ key, phrase, label }`. The phrase reads inside the sentence ("a
  garden party"), the label on the sheet and in the enquiry ("Garden party").
- `guests`: bands. A key starting with a number (`'20_50'`) gives the lower bound.
- `needs`: `{ key, phrase, label, roles, adds }`. `roles` are the role keys the
  visitor can count straight away. `adds` is the one role that choosing the
  need puts on the sheet as 1 ("you asked"): bar staff, waiting, a kitchen team
  (chefs). Null adds nothing ("the right team", "a mixed team", performers).
- `PLANNER_ROLES`: a new role. `pricing: 'standard'` prices it at the
  Standard or Premium rate; `'by_vergo'` reads "Priced by VERGO";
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
| `r` | roles: `[[key, count, suggested 0/1], ...]` |
| `x` | suggestions the visitor removed |
| `s`, `f` | call and finish, `HH:MM` |
| `l` | `p` for Premium |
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
