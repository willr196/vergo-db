# Brand assets

There is no logo. The gold V mark was retired on 26 November 2026, and the
green placeholder V that replaced it was taken off the site the same day (both
are in git history if ever wanted). The brand is:

- **The wordmark**: "VERGO" set in the site's own type (Work Sans 600,
  letter-spaced) in the header, the footer, the share cards and the phone
  app's own screens. It is text, not an image.
- **No picture** where browsers look for one. Pages declare a blank tab icon
  (`<link rel="icon" href="data:,">`, in `apps/api/views/partials/head.eta`, the
  admin pages and `login.html`), which also stops browsers requesting
  `/favicon.ico`. There is no touch icon, web manifest or `logo.png`, and the
  structured data names no `logo`.
- **The phone app's home-screen icon** is the one exception: an app can't be
  installed without an icon, so it keeps the green Instrument Serif V on
  charcoal until there's a logo. The splash is plain charcoal.

One script builds what images there are, from the repo root:

    node design/brand/build-brand.js

It needs Chrome (the cards and the app's V are set in the site's fonts, so a
browser renders them) and uses apps/api's sharp.

| File | Used for |
| --- | --- |
| `apps/api/public/images/og/*.jpg` | per-page share cards, 1200x630 |
| `apps/mobile/assets/icon.png` | the phone app's icon, 1024, opaque (iOS refuses transparency) |
| `apps/mobile/assets/adaptive-icon.png` | Android's icon: the V alone, small enough for its round crop |

The Android icon sits on `#1C1F22`, set in `apps/mobile/app.json`, as does the
splash. A changed app icon reaches phones only with a new app build.

The share cards' words are in the `CARDS` list in the script, taken from each
page's own heading and opening line. They carry no prices and no promises: a
card is cached by every site it has been shared to, so a figure on it outlives
the rate. (The old home card still said £18.50 and "the same day" long after
both changed.) About carries the founder photo; the seasonal cards carry the
Christmas tree and New Year burst from `apps/api/public/images/special-events`.
The cards are served `no-cache` (`apps/api/src/index.ts`), so rebuilding them in
place is enough; social sites keep their copy until the page is re-scraped.

## When a logo arrives

1. Put the master here (a vector if possible).
2. Browser tab: make a `favicon.ico` (16/32/48) in `apps/api/public` and point
   the `rel="icon"` links back at `/favicon.ico` (head.eta, the admin pages,
   login.html, `scripts/validate-page-consistency.js` and the test in
   `src/__tests__/siteHeaders.test.ts`). Serve it `no-cache` in `index.ts`, or
   returning visitors keep the old one for a week.
3. Home screen and Google: add back `apple-touch-icon.png`, a web manifest
   with 192/512 icons, and a `logo.png` for the `logo` in the home page's and
   the blog's structured data (`views/pages/index.eta`,
   `src/site/blog/template.js`).
4. In `build-brand.js`, replace the V in `iconHtml` with the logo, and the
   "VERGO" `.wordmark` in `cardHtml` if the logo includes the name. If the
   header should show it, give `.brand-mark` in `apps/api/public/vergo-site.css`
   a background and `display: block` (the seasonal pages already do that with
   their own art).
