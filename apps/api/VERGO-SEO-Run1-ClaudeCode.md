# VERGO: SEO Run 1, service pages and technical gaps

**For:** Claude Code, working in the `vergo-db` repo (`apps/api`).
**Goal:** win search traffic for the services VERGO genuinely sells, without changing how the homepage looks or feels.
**Principle:** simple on the surface, powerful underneath.

This is Run 1 of 2. Run 2 (Our work and case studies, commercial enquiry fields, analytics and festival/exhibition pages) comes later. Don't start it.

---

## 0. Before you write anything

1. Read `CLAUDE.md` / `AGENTS.md` if present, then: `src/index.ts` (the `LEGACY_REDIRECTS` map, the canonical-host middleware, the page routes), `src/site/sitemap.ts`, `src/site/view.ts`, `src/site/render.ts`, `src/site/blog/`, `views/pages/hire.eta`, `views/pages/special-events/*.eta`, `views/partials/`, `src/config/pricing.ts`, `src/site/rates.ts`, `public/robots.txt`, and the tests in `src/__tests__/` (especially `seo.test.ts`, `site-consistency.test.ts`, `publicPagesSmoke.test.ts`, `pricing.test.ts`).
2. Run `npm test` in `apps/api` and record the baseline.
3. Write a short audit (in the PR description, not a new doc page) covering:
   - what already works: canonical host, robots, sitemap, JSON-LD, redirects, metadata;
   - the actual gaps;
   - every legacy URL that currently redirects away from a dedicated service page.
4. **Verify, don't rebuild.** Much of the technical SEO already exists:
   - `vergoltd.com` is the canonical host, `www` redirects, and `vergo-app.fly.dev` is kept out of the index;
   - `robots.txt` lists the sitemap;
   - `sitemap.ts` has lastmod from git;
   - `LEGACY_REDIRECTS` exists;
   - `pricing.ts` is the single source of rates.

   Fix gaps only. Don't replace working systems.

---

## 1. Hard rules

- **The homepage stays visually identical.** Don't touch the planner, its copy, layout or behaviour. You may make small, invisible SEO changes there: title, meta description, JSON-LD, and one link target change if section 4 calls for it.
- **Keep the existing header** (Services, Christmas, Our work, Prices, About, Work for us, phone, WhatsApp, CTA). Don't add items, mega-menus or dropdowns. Don't remove it.
- **No keyword-stuffed footer.** No new homepage sections. No pop-ups or floating sales buttons. No pink.
- **Prices come only from `PRICING` / the rate card** (`siteTokens()` / `rate-block` partial / `VergoQuoteCalc`). Never type a price into a template. If a role has no public rate, say it's priced per booking.
- **No invented facts:** no client names, logos, headcounts, capacity limits, response times, accreditations, festival experience, review ratings or statistics. Where a fact needs Will's confirmation, put `[CONFIRM: …]` in an HTML comment, not visible text, and list it in the PR.
- **No doorway pages.** Each page must be genuinely different and useful: different audience, different roles, different questions. If two topics serve the same buyer, merge them.
- **No hidden text, no cloaking, no "instructions to AI" anywhere.**
- Existing flows untouched: `/book`, `/message`, `/plan`, admin, staff, `/api/v1/*` response shapes.
- Work on a branch (`feature/seo-run-1`), commit in logical steps, open a PR with screenshots. **Don't deploy.**

---

## 2. Facts you may use (verified by the owner)

- **Business:** VERGO (Vergo Ltd, trading as Vergo Staffing), founder-led, London and Birmingham. Company no. 16627585.
- **Staff:** all staff are employed by VERGO on PAYE, not freelancers.
- **Insurance:** employers' liability and public liability insurance in place.
- **Roles with public rates:** see `PRICING` and the rate card (waiting, bar, front of house/hosts, runners, kitchen porters, chefs, themed staff). Security, cleaners and managers are priced per booking. Read the current list from config; don't copy this one.
- **Booking terms:** 4-hour minimum, after-midnight uplift and payment terms all come from `PRICING`. Read them; don't restate numbers by hand.
- **Production catering (real, recurring):** VERGO supplies kitchen staff to a production caterer that feeds cast and crew at a film studio kitchen in London: cooks and a kitchen porter, on recurring weekly rotas, with chefs and the porter on staggered shift times. VERGO supplies the staff; the caterer runs the catering. **Never name the client or the production.**
- **Corporate and private work (real):** silver-service waiting for a luxury brand reception in Mayfair; event staff for a PR agency; private parties and Christmas drinks; bar staff in Soho. Describe these anonymously ("a luxury brand reception in Mayfair"). No names.
- **Positioning:** the business focuses on caterers and hospitality buyers. It doesn't pitch directly to TV and film productions.

If you need a fact that isn't here, use a `[CONFIRM]` comment. Don't guess.

---

## 3. The pages to build (Run 1: six pages, no more)

Build these as **real, server-rendered Eta pages** with a shared, reusable template (section 5). Each page needs a distinct title, meta description, H1, intro, body, buyer questions and next step.

| URL | Page | Primary audience | Suggested title (≤60 chars) |
|---|---|---|---|
| `/hire/production-catering` | Production catering staff | Production and contract caterers | Production Catering Staff London \| VERGO |
| `/hire/corporate-events` | Corporate event staff | Event managers, PR and brand agencies, office managers | Corporate Event Staff London \| VERGO |
| `/hire/bar-staff` | Bar staff and bartenders | Private hosts and event organisers | Bar Staff & Bartender Hire London \| VERGO |
| `/hire/waiting-staff` | Waiting staff | Private hosts, caterers, venues | Waiting Staff Hire London \| VERGO |
| `/hire/kitchen-porters` | Kitchen porters | Caterers, restaurants, event kitchens | Kitchen Porter Hire London \| VERGO |
| `/hire/regular-staff` | Regular staff for businesses | Caterers, venues, hospitality businesses with ongoing needs | Regular Hospitality Staff for Businesses \| VERGO |

Titles are suggestions; keep them accurate and under ~60 characters. Mention Birmingham in the body where it's true, not in every title.

### What each page must contain (adapt the order; don't force identical pages)

1. **A clear opening statement** in VERGO's voice (direct, warm, specific). One or two sentences on what VERGO supplies and for whom.
2. **What's included:** the roles relevant to this page, with prices from the rate card (the `rate-block` partial or tokens), the 4-hour minimum, and how timings and overruns work. Pull everything from config.
3. **How VERGO does it:**
   - PAYE staff;
   - staff chosen and briefed for the job;
   - client's dress code followed (VERGO has no uniform);
   - insured;
   - replacement if someone drops out, but only where the existing /hire copy already promises it. Reuse that wording; don't strengthen it.
4. **Evidence:** one anonymised, real example from section 2 where it fits. Production catering uses the studio kitchen example. Corporate uses the Mayfair reception and the PR agency. If there's no real example, leave the section out.
5. **Buyer questions:** 3–6 that a real buyer of *this* service would ask. Answer them accurately from config and the facts above, and use the existing FAQ partial or styles. For example:
   - production catering: "Can you supply the same people each week?", "Do you run the catering?" (No: we supply staff to caterers.)
   - bar staff: "How many bartenders do I need?"; answer with "it depends, and we'll advise", not an invented ratio.
6. **Next step:**
   - primary: **"Plan your event →"** to the homepage planner, pre-filled with this page's role (reuse the planner's existing prefill if there is one; if not, add a minimal `/?need=bar#plan` style prefill that only sets structured choices);
   - secondary: "Book staff" (`/book`, pre-selecting the role if `/book` supports it);
   - for `production-catering` and `regular-staff`: the main action is **"Talk to us about regular staff"**, to `/message?context=Regular%20staff` (or the nearest existing route). Keep the planner as a secondary link.
7. **Contextual links** to 2–3 related pages (e.g. bar staff ↔ waiting staff ↔ corporate events; production catering ↔ kitchen porters ↔ regular staff). Use plain `<a href>` links in the text, not a link farm.

**Length:** as long as it's useful, and no padding. Roughly 300–700 words of real content per page is typical. No word-count targets.

**Voice:** British English. Plain, specific and confident. Avoid: world-class, unrivalled, seamless, leading, premier, guaranteed.

---

## 4. Redirects: point old URLs at the new pages

- **Remove** these from `LEGACY_REDIRECTS`, so they serve the new pages with a 200: `/hire/production-catering`, `/hire/corporate-events`, `/hire/bar-staff`, `/hire/waiting-staff`, `/hire/kitchen-porters`.
- **Repoint** older aliases to the new pages in **one hop** (301):
  - `/waiting-staff-london` → `/hire/waiting-staff`
  - `/temporary-bar-staff-london` → `/hire/bar-staff`
  - `/kitchen-porters-london` → `/hire/kitchen-porters`
  - the blog bartender posts currently going to `/hire#bar-staff` → `/hire/bar-staff`
  - any other alias in the map whose topic now has a dedicated page.
- Leave `/gallery` and every other redirect alone (Run 2).
- Add a **URL migration table** to the PR: old URL → new target → status code.
- Every redirect must still resolve in one hop to a page that returns 200. Extend the existing redirect test to cover this.

---

## 5. The reusable service-page template

- Data-driven: one config file (e.g. `src/site/servicePages.ts`) with one entry per page: slug, title, description, H1, intro, roles (rate-card keys), evidence key, FAQ items, related slugs, primary CTA type, JSON-LD service type. Plus one Eta template (e.g. `views/pages/service.eta`) and a route that renders any entry.
- Adding a page later = adding one config entry (and its copy). Document this in a short comment at the top of the config file.
- **Design:** use the existing Greenroom system (`vergo-theme.css` tokens, Unbounded/Inter/JetBrains Mono, Call Sheet styling). Editorial and calm, with big type for the H1, generous space and one clear action. No stock-photo heroes and no card grids. It should feel like the same site as the homepage. Paper sections with green text for long reading are fine.
- Breadcrumb at the top (Home › Services › Bar staff), visible and in JSON-LD.
- Works without JavaScript. Mobile first. WCAG AA. No new front-end dependencies. No inline scripts (CSP).

---

## 6. Discovery: crawlable links without clutter

Every new page needs at least one normal `<a href>` link from an existing indexable page. In order of preference:

1. **/hire:** each role section on `/hire` gets a short "More about bar staff →" link to its page, plus a short line linking production catering, corporate events and regular staff. This is the main hub.
2. **Homepage "What we do" tiles:** check the People/Hospitality/Experiences link targets. If one can naturally point to a new page without changing the design (e.g. a text link inside an existing description), do it; otherwise leave the homepage alone.
3. **"Recently on the Call Sheet" production catering entry:** link it to `/hire/production-catering` if the entry exists and the design allows a link.
4. **Contextual links** between the new pages (section 3.7).

Don't add a footer link list or a homepage service index.

---

## 7. Technical SEO for the new pages

- **Sitemap:** add the six pages to `PAGES` in `src/site/sitemap.ts` (run or follow `tools/sitemap-lastmod.mjs` for lastmod). Redirected URLs must not appear in it.
- **Canonical:** a self-referencing absolute `https://vergoltd.com/...` canonical on every new page.
- **Meta:** unique title and description, plus Open Graph and Twitter tags, using the existing helpers.
- **JSON-LD:** a `Service` (provider → the existing Organization `@id`, `areaServed` London, plus Birmingham only where the page's text says so) and a `BreadcrumbList`. Hash any new JSON-LD the same way the existing JSON-LD is hashed for the CSP. **No review or rating markup.**
- **Homepage meta only:** update the title to something like "Event & Hospitality Staff London & Birmingham | VERGO" and refine the meta description to mention event staffing and the planner. Visible homepage copy stays unchanged.
- **robots.txt:** leave it as it is unless the audit finds a real problem. Don't change any AI-crawler rules; record their current state in the PR.
- Check: no accidental `noindex` on the new pages; genuine 404s for unknown `/hire/*` paths (not soft 404s).

---

## 8. Tests (must pass, and must be added)

Extend the existing suites rather than creating parallel ones. Add tests that:
- each new page returns 200, with one H1, a unique title and description, and a self-canonical;
- each new page is in the sitemap, and no redirected URL is;
- each new page has at least one internal `<a href>` from another indexable page (crawl the rendered HTML of `/`, `/hire` and the new pages);
- every `LEGACY_REDIRECTS` entry resolves in one hop to a 200;
- the new pages contain no hardcoded `£` amounts that don't match the rate card (follow the pattern in `site-consistency.test.ts`);
- the JSON-LD parses, and has no `aggregateRating` or `review`;
- an unknown `/hire/whatever` returns 404.

Run the full `npm test`. **Don't report tests as passing unless you ran them.**

---

## 9. PR and report

The PR description must include:
1. The audit: what already worked and what was missing.
2. The changed files.
3. The new pages, with screenshots (mobile 390 and desktop 1440) of at least production catering and bar staff.
4. The URL migration table.
5. Where each new page is linked from.
6. Confirmation that the homepage looks unchanged (before and after screenshots).
7. Test results (real output).
8. Every `[CONFIRM: …]` item for Will.
9. **Owner actions** Claude Code can't do: verify Google Search Console and Bing Webmaster Tools, and submit the sitemap; complete the Google Business Profile (services, areas, photos); collect Google reviews; get listed in two or three event-supplier directories.
10. Suggested Run 2 items, based on what you found.

**Done means:** six genuinely useful service pages, crawlable from /hire; old URLs pointing at them in one hop; the homepage unchanged; all tests green; nothing invented; nothing deployed.
