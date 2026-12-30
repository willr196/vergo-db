# VERGO Events Platform

## Architecture
Monorepo with three apps:
- `apps/api` - Express.js backend, Prisma ORM, PostgreSQL, deployed on Fly.io
- `apps/mobile` - React Native/Expo (TypeScript), Zustand state, Axios API client
- `apps/api/public/` - Web frontend (static HTML/JS pages)
- `apps/scheduling` - VERGO Scheduling: the desktop admin tool's Svelte screens, built into
  `apps/api/public/scheduling/` (commit the build). API in `apps/api/src/scheduling/`. See docs/VERGO-SCHEDULING.md

## Auth
- Web: session-based (`express-session`, cookie `vergo.sid`)
- Mobile: JWT (`Authorization: Bearer <token>`), access tokens 15m, refresh tokens 30d
- Mobile endpoints: `/api/v1/mobile/*` and `/api/v1/user/mobile/*`, `/api/v1/client/mobile/*`

## Commands
- API: `cd apps/api && npm run dev` (dev), `npm run build` (build), `npm start` (prod)
- Mobile: `cd apps/mobile && npx expo start`
- DB: `cd apps/api && npx prisma migrate dev`, `npx prisma generate`
- Type check mobile: `cd apps/mobile && npx tsc --noEmit`

## Code Style
- TypeScript throughout (mobile), ES modules
- Mobile uses Zustand stores in `src/store/`
- API responses: web returns raw JSON, mobile wraps in `{ ok: true, ... }`
- Theme (public site, "Greenroom", from 1 Dec 2026; muted 8 Dec): green ground
  (#173D33, deep #0E2A23), one soft emerald accent (#5ED6A2, ink #0B0B16),
  foggy Paper (#ECEEEB) for light sections. The homepage booking banner alone is
  blue-green with champagne gold (--vg-banner*, 30 Dec), under a large green VERGO. Type (from 7 Dec 2026): Instrument Serif for headlines
  (one weight; keep it 24px and up), Inter for text, labels and prices
  (--vg-font-label), self-hosted; buttons softly squared, not pills. Every
  colour and type size is a --vg-* token in public/vergo-theme.css (loaded
  before vergo-site.css, whose old names point at them); no hex in components.
  ?palette=mint|ice tries an accent preset. The Christmas page keeps its own
  seasonal palette. The login page (vergo-public-pages.css) and the admin
  panel (#D4AF37) have their own styles.
- The homepage is the planner: a blue-green banner of five fields, four staff photo squares around it, that becomes a Call Sheet (/plan#v1...),
  sent as an ENQUIRY with context "Call sheet". Rules, options and roles in
  src/config/planner-rules.ts; logic in public/pages/js/planner-engine.js. See
  docs/planner.md.
- One price function: priceTeam in public/pages/js/quote-calc.js (early-booking discount included), used by the
  planner and /book; neither works out a price itself (roundTwo.test.ts prices the same bookings both ways).
- Reviews are one list (Admin > Site content > Reviews); each is ticked for the pages it suits: forParties,
  forKitchen, forGeneral. A page asks for its topic (`review` in servicePages.ts and workPages.ts; view.ts leadReview).
- /book lists the roles in groups (BOOK_GROUPS and ROLE_NOTES in planner-rules.ts), each
  with its rate; one service level per booking (pricing.ts bookingLevel: a cocktail
  specialist makes it Premium; mixedTeamPricing, off, previews per-role pricing). The
  regular brief is /message?context=Regular staff. See docs/website-simplification.md.
- From 30 Dec 2026: no weddings or New Year's Eve page (both redirect; the 31 December rate stays), and no
  prices on /hire or /birmingham. Role rates are on /book, the service pages and /terms. Kitchen porters have their own rate
  (PRICING.kitchenPorterRate, £19 at either level); event supervisors are £26. New rates mean a new Terms version.
- Public pages are Eta templates in apps/api/views/pages/, rendered on request
  (routes: VIEW_ROUTES in src/site/view.ts; blog: content/blog/*.md). Prices,
  terms, contact details and the header/footer/rate/guarantee blocks come from
  src/config/pricing.ts and src/site/, overlaid by what's edited in Admin >
  Site content (src/site/store.ts). In templates use it.t.* and it.blocks.*.
  Never hand-write a price or promise into a page. See README.md.

## IMPORTANT
- Always run type checking after mobile changes
- Test API changes against both web session auth AND mobile JWT auth
- Prisma schema is source of truth for data model

## Admin Panel
- Location: apps/api/public/
- Five sections, each page a tab in one (SECTIONS in public/js/admin-nav.js):
  Inbox (admin-today = the morning view, where login lands: next 48h cover and
  what needs a person, src/ops/today.ts; admin-requests, admin-job-applications, admin-screening = CVs Claude flagged,
  a person decides, admin-quotes, admin-todo = the team's checklist),
  Board (/scheduling/, admin-jobs), People (admin = pipeline, admin-staff-pay =
  the one Staff list (the Ops roster /ops#/workers lands here with its filters;
  Add person and Login link live here), each row opening admin-staff-profile, admin-pay-run,
  admin-payroll-history = Payments: Pay run payments and past payroll records in one
  list (/ops#/payroll lands here),
  admin-hours = who worked: board crew + Ops shifts, gaps, log hours onto the board,
  and the timesheets (confirm times, dispute, resolve, client approval; /ops#/timesheets lands here);
  admin-staff is the old directory, off the tabs, linked from Staff),
  Ops (tabs: Bookings, Rota, Right to work, Documents and More are /ops#/... screens
  with no menu of their own, admin-nav.js picks the tab from the hash; admin-clients = the one Clients list: app sign-ups to approve + Ops
  clients with type, terms and bookings, /ops#/clients lands here; admin-bookings,
  admin-sheets = Google Sheets read in, see
  docs/VERGO-OPS.md), Settings (admin-site-content, admin-comms = push,
  broadcast and the Monday email (src/services/weeklyDigest.ts), admin-settings: account,
  admin users, Pay and pension, Client terms; the last two were Ops > Settings, /ops#/settings lands there).
  A new page goes into a section, not onto the sidebar. Login lands on Inbox > Today.
- Staff pay: a shift is a Booking row on an Ops booking; no separate Shift table.
  Pay = max(hours, minimum) x the rate copied onto the shift (src/ops/staffPay.ts),
  paid = staffPaidAt, set once StaffPayment allocations cover the shift. Money
  in and out are separate records with reversals (src/ops/payments.ts,
  docs/run-o-payments.md). Night pay: +25% on the shift's rate for hours after
  midnight (STAFF_NIGHT_PAY, docs/run-o-night-pay.md). API in src/routes/ops/pay.ts. Ops shifts are invoiced in
  Ops and paid only in Pay run: App bookings (admin-bookings) lists and acts on
  client-app bookings only (opsBookingId null).
- Quotes: an Ops booking issues numbered quote versions, frozen when issued; approval is
  recorded against one version; the client copy (/ops/print/quote/:id) has no pay or costs
  (src/ops/quotes.ts, docs/run-o-quotes.md).
- Payment and cancellation for one-off events: BOOKING_TERMS in src/config/pricing.ts (25% deposit, the rest
  7 days before, 25/50/100% inside 14 days/7 days/48 hours). Every page, the Call Sheet, quotes and the
  Terms are built from it; not editable in Admin. Regular staffing keeps its agreed terms.
- Clients are charged by position from 24 Dec 2026: one minimum per position, a replacement
  fills the leaver's position, uncovered time not charged, overruns in started 30-min blocks
  (src/ops/positionBilling.ts, docs/run-o-position-billing.md). Staff pay is unchanged.
- One way to do each thing on every admin page (public/js/admin-core.js):
  AdminCore.confirm / AdminCore.ask, never confirm() or prompt();
  AdminCore.onRefresh(loader) for the top bar's "Updated 14:05 ↻";
  AdminCore.paginationHtml for pagers; filters apply as they change (no Apply);
  the page's add button sits last in the top bar; row actions are btn-ghost,
  one btn-primary at most, btn-danger-quiet for destructive (btn-danger only
  on a dialog's final step); <title> = the tab's label; body class="as-panel".
  Don't hand-version asset links: admin pages are served with content-hash
  ?v= stamps (versionAssetUrls in src/index.ts).
- Admin pages load straight away: the server already sends signed-out visitors to
  login and the API's 401 does the rest, so no session check first, and loads that
  don't need each other run together. The sidebar's counts are one call
  (/api/v1/admin/stats/sidebar). List tables take class="as-cards" (cards on a
  phone, AdminCore.labelCards), row buttons go in .as-row-actions, long to-do
  lists fold with AdminCore.foldList. adminPages.test.ts checks the house rules.
- The Scheduling board (/scheduling/) is still a separate data set; Ops >
  Import brings it across (src/ops/boardImport.ts). See docs/VERGO-SCHEDULING.md.
- Admin > Jobs listings come from the board (Job.schedSynced) or from an Ops
  booking's role, "Post in the app" (Job.opsSynced, src/ops/appJobs.ts): Ops
  owns dates, times, venue, headcount, pay and crew; people put on from the
  listing go through Ops' createAssignment checks.
- Backend routes: apps/api/src/routes/admin*.ts, jobs.ts, jobApplications.ts, contacts.ts
- Auth: session-based (web), same as the rest of the web platform
- Stack: vanilla HTML/CSS/JS (no framework), dark theme (#0a0a0a bg, #D4AF37 gold accent).
  Admin keeps #D4AF37; the public site is Greenroom green with an emerald accent.
- Chart library to use: Chart.js from cdnjs CDN
```

---

**Step 3 — Run it:**
```
/clear
/build-admin