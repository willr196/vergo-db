# Brand assets

The gold V mark was retired on 26 November 2026 (it is in git history if ever
wanted). Until a new logo arrives, the brand is:

- **The wordmark**: "VERGO" set in the site's own type (Work Sans 600,
  letter-spaced) in the header, the footer and the share cards. It is text,
  not an image.
- **A placeholder V** for the places that need a picture: browser tab, home
  screen, Google's logo slot. A V in Instrument Serif (the site's heading
  serif), green #6FC29B on charcoal #1C1F22: the colours and type of "Wherever
  you go, VERGO."

Everything here is built by one script, from the repo root:

    node design/brand/build-brand.js

It needs Chrome (the V and the cards are set in the site's fonts, so a browser
renders them) and uses apps/api's sharp.

| File | Used for |
| --- | --- |
| `design/brand/vergo-v.png` | 1024px V, to upload anywhere that does its own resizing |
| `apps/api/public/favicon.ico` | browser tab: 16/32/48 in one .ico (strokes thickened so the V survives at 16px) |
| `apps/api/public/apple-touch-icon.png` | iOS home screen, 180px |
| `apps/api/public/logo.png` | structured data `logo` (Organization, blog publisher), 512px |
| `apps/api/public/images/icons/vergo-192.png`, `-512.png` | web manifest (`site.webmanifest`) |
| `apps/api/public/images/og/*.jpg` | per-page share cards, 1200x630 |
| `apps/mobile/assets/icon.png` | the phone app's icon, 1024, opaque (iOS refuses transparency) |
| `apps/mobile/assets/adaptive-icon.png` | Android's icon: the V alone, small enough for its round crop |
| `apps/mobile/assets/splash-icon.png` | the app's splash: the V alone, smaller |
| `apps/mobile/assets/favicon.png` | the app's web build, 48px |

The clear app images sit on `#1C1F22`, set in `apps/mobile/app.json` (the
splash and Android icon `backgroundColor`). The app's own screens keep their
gold-on-light palette. A changed app icon reaches phones only with a new app
build.

The share cards' words are in the `CARDS` list in the script, taken from each
page's own heading and opening line. They carry no prices and no promises: a
card is cached by every site it has been shared to, so a figure on it outlives
the rate. (The old home card still said £18.50 and "the same day" long after
both changed.) About carries the founder photo; the seasonal cards carry the
Christmas tree and New Year burst from `apps/api/public/images/special-events`.

## When the new logo arrives

1. Put the master here (a vector if possible: every PNG would then be a few KB).
2. In `build-brand.js`, replace the V in `iconHtml` with the logo, and the
   "VERGO" `.wordmark` in `cardHtml` if the logo includes the name.
3. If the header should show it, give `.brand-mark` in
   `apps/api/public/vergo-site.css` a background and `display: block` (the
   seasonal pages already do that with their own art).
4. Run the script. The favicon, touch icon, `logo.png` and the cards are served
   `no-cache` (`apps/api/src/index.ts`), so replacing them in place is enough;
   social sites keep their copy of a card until the page is re-scraped.
