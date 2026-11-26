// Builds the brand files: the site's icons (favicon, touch icon, logo.png, the
// web manifest's icons), the per-page share cards in images/og/, and the phone
// app's icon, Android icon, splash image and web favicon (apps/mobile/assets).
// Run from the repo root:  node design/brand/build-brand.js
// Needs Chrome (the cards and the V are set in the site's own fonts, so they
// are rendered by a browser) and apps/api's sharp. See README.md here.
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const sharp = require(require.resolve('sharp', { paths: [path.join(__dirname, '../../apps/api')] }));

const ROOT = path.join(__dirname, '../..');
const P = (p) => path.join(ROOT, p);
const PUBLIC = P('apps/api/public');
const url = (p) => 'file:///' + path.join(PUBLIC, p).replace(/\\/g, '/');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

// The site's tokens (apps/api/public/vergo-site.css :root), and Christmas's.
const T = { bg: '#1C1F22', ink: '#F3F1EC', soft: '#D4D2CC', muted: '#A2A8AE', accent: '#6FC29B', accentRgb: '111, 194, 155' };
const XMAS = { bg: '#0c1f17', ink: '#f7f5ef', soft: '#dde5df', muted: '#a9b8af', accent: '#d9b85c', bar: '#c8323f', accentRgb: '200, 50, 63' };

const FONTS = `
@font-face { font-family: 'Work Sans'; font-weight: 400 600; src: url('${url('fonts/work-sans-latin.woff2')}') format('woff2'); }
@font-face { font-family: 'Instrument Serif'; src: url('${url('fonts/instrument-serif-latin.woff2')}') format('woff2'); }
@font-face { font-family: 'IBM Plex Mono'; font-weight: 400 500; src: url('${url('fonts/ibm-plex-mono-500-latin.woff2')}') format('woff2'); }
html, body { margin: 0; overflow: hidden; }`;

/* ------------------------------------------------------------------ icons */

// The placeholder mark until the new logo: a V in the site's heading serif,
// green on charcoal (the green of "Wherever you go, VERGO."). `heavy` thickens
// the hairlines for the favicon sizes, where they would otherwise vanish.
// `scale` shrinks the V inside the same square, and `clear` leaves the square
// transparent, for the app's Android icon and splash (app.json sets the colour).
const iconHtml = (size, heavy, { scale = 1, clear = false } = {}) => `<!doctype html><html><head><style>${FONTS}
html, body { width: ${size}px; height: ${size}px; background: ${clear ? 'transparent' : T.bg}; }
.v { width: ${size}px; height: ${size}px; display: flex; align-items: center; justify-content: center; box-sizing: border-box;
  padding-top: ${Math.round(size * 0.066 * scale)}px; font-family: 'Instrument Serif'; font-size: ${Math.round(size * 0.84 * scale)}px; line-height: 1; color: ${T.accent};
  ${heavy ? `-webkit-text-stroke: ${(size * 0.022).toFixed(1)}px ${T.accent};` : ''} }
</style></head><body><div class="v">V</div></body></html>`;

/* ------------------------------------------------------------- share cards */

// One card per file in images/og. Words come from each page's own heading and
// opening line. No prices and no promises: a card is cached by every site it
// is shared to, so a figure on it outlives the rate (the old home card still
// said £18.50 and "the same day" long after both were dropped).
const CARDS = [
  { file: 'home', eyebrow: 'VERGO Staffing', title: 'Event staff hire in London and Birmingham', line: 'Waiting staff, bartenders, kitchen porters and event teams, selected and briefed for your booking.' },
  { file: 'hire', eyebrow: 'Hire staff', title: 'Event staff for hire', line: 'Waiting, bar, kitchen porters, runners, hosts, chefs, cleaners and security, in London and Birmingham.' },
  { file: 'waiting-staff', eyebrow: 'Waiting staff', title: 'Waiting staff hire in London', line: 'For receptions, canapés, seated dinners and the clear down, briefed on your running order.' },
  { file: 'bar-staff', eyebrow: 'Bar staff', title: 'Bar staff hire in London', line: 'For receptions, private parties, pop-ups and venues with more bar than team.' },
  { file: 'kitchen-porters', eyebrow: 'Kitchen staff', title: 'Kitchen porter hire in London', line: 'Wash-up, waste and clear down for events, caterers, venues and production kitchens.' },
  { file: 'weddings', eyebrow: 'Weddings', title: 'Wedding staff hire in London', line: 'For couples, planners and dry-hire venues, briefed on your running order.' },
  { file: 'production-catering', eyebrow: 'Film and TV', title: 'Catering staff for film and TV productions', line: 'Kitchen teams for production caterers and studio kitchens.' },
  { file: 'book-an-event', eyebrow: 'Full events', title: 'Book a whole event with us', line: 'Food, bar and staff, run by one company.' },
  { file: 'work', eyebrow: 'Work for us', title: 'Event shifts in London', line: 'Weddings, corporate functions, private parties and production catering.' },
  { file: 'blog', eyebrow: 'VERGO Staffing guides', title: 'What event staffing actually costs, and how it works', line: 'Written by the founder.' },
  { file: 'about', eyebrow: 'About VERGO', title: 'Picked and briefed by the founder', line: 'London event staff, now in Birmingham too.', photo: 'images/about/founder.webp' },
  { file: 'special-events', eyebrow: 'Seasonal', title: 'Christmas and New Year’s Eve staff', line: 'Staff for the busiest weeks of the year, in London and Birmingham.', art: ['images/special-events/vergo-christmas-tree.svg', 'images/special-events/vergo-new-year-burst.svg'] },
  { file: 'christmas', eyebrow: 'A VERGO Christmas', title: 'Christmas party staff', line: 'Bar, waiting and kitchen staff for your Christmas party, straight or themed.', art: ['images/special-events/vergo-christmas-tree.svg'], theme: XMAS },
];

const cardHtml = (c) => {
  const t = c.theme || T;
  const side = c.photo || c.art;
  return `<!doctype html><html><head><style>${FONTS}
html, body { width: 1200px; height: 630px; }
body { position: relative; background: ${t.bg}; font-family: 'Work Sans'; color: ${t.ink};
  background-image: radial-gradient(80% 90% at 0% 0%, rgba(${t.accentRgb}, 0.16), rgba(${t.accentRgb}, 0) 62%); }
.text { position: absolute; left: 72px; top: 64px; bottom: 76px; width: ${side ? 600 : 1040}px; display: flex; flex-direction: column; }
.wordmark { font-weight: 600; font-size: 24px; letter-spacing: 0.34em; }
.body { margin: auto 0; }
.eyebrow { font-family: 'IBM Plex Mono'; font-weight: 500; font-size: 20px; letter-spacing: 0.2em; text-transform: uppercase; color: ${t.accent}; }
h1 { margin: 22px 0 0; font-family: 'Instrument Serif'; font-weight: 400; font-size: ${side ? 72 : 80}px; line-height: 1.02; letter-spacing: -0.01em; }
p { margin: 22px 0 0; font-size: 27px; line-height: 1.4; color: ${t.soft}; }
.url { font-family: 'IBM Plex Mono'; font-size: 18px; letter-spacing: 0.06em; color: ${t.muted}; }
.side { position: absolute; right: 0; top: 0; bottom: 12px; width: 480px; display: flex; align-items: center; justify-content: center; gap: 28px; }
.side img.photo { width: 100%; height: 100%; object-fit: cover; }
.side img.art { width: ${c.art && c.art.length > 1 ? 170 : 230}px; height: auto; filter: drop-shadow(0 18px 40px rgba(0, 0, 0, 0.45)); }
.bar { position: absolute; left: 0; right: 0; bottom: 0; height: 12px; background: ${t.bar || t.accent}; }
</style></head><body>
<div class="text"><div class="wordmark">VERGO</div><div class="body"><div class="eyebrow">${c.eyebrow}</div><h1>${c.title}</h1>${c.line ? `<p>${c.line}</p>` : ''}</div><div class="url">vergoltd.com</div></div>
${c.photo ? `<div class="side"><img class="photo" src="${url(c.photo)}" alt=""></div>` : ''}
${c.art ? `<div class="side">${c.art.map((a) => `<img class="art" src="${url(a)}" alt="">`).join('')}</div>` : ''}
<div class="bar"></div></body></html>`;
};

/* ----------------------------------------------------------------- render */

async function withChrome(fn) {
  const port = 9611;
  const profile = path.join(require('os').tmpdir(), 'vergo-brand-build');
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--allow-file-access-from-files', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    let target;
    for (let i = 0; i < 60 && !target; i++) { try { target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json(); } catch { await sleep(200); } }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    let id = 0; const pending = new Map(); const listeners = [];
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { pending.get(d.id)(d.result); pending.delete(d.id); } else listeners.forEach((l) => l(d)); };
    await new Promise((r) => (ws.onopen = r));
    const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
    await send('Page.enable');
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'vergo-brand-'));
    const shot = async (html, w, h, { clear = false } = {}) => {
      const file = path.join(tmp, `${++id}.html`); fs.writeFileSync(file, html);
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      // Without an override the page's canvas is white, so "transparent" would render white.
      await send('Emulation.setDefaultBackgroundColorOverride', clear ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {});
      const loaded = new Promise((r) => listeners.push((d) => d.method === 'Page.loadEventFired' && r()));
      await send('Page.navigate', { url: 'file:///' + file.replace(/\\/g, '/') });
      await loaded;
      await send('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))))', awaitPromise: true });
      const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
      return Buffer.from(r.data, 'base64');
    };
    await fn(shot);
    ws.close();
  } finally {
    chrome.kill();
  }
}

(async () => {
  await withChrome(async (shot) => {
    // Icons. Large ones from a 1024 render; favicon sizes from the heavier one.
    const master = await shot(iconHtml(1024, false), 1024, 1024);
    const heavy = await shot(iconHtml(512, true), 512, 512);
    const at = (src, n) => sharp(src).resize(n, n, { kernel: 'lanczos3' });
    fs.writeFileSync(P('design/brand/vergo-v.png'), await at(master, 1024).png({ compressionLevel: 9 }).toBuffer());
    fs.writeFileSync(P('apps/api/public/logo.png'), await at(master, 512).png({ compressionLevel: 9 }).toBuffer());
    fs.writeFileSync(P('apps/api/public/apple-touch-icon.png'), await at(master, 180).png({ compressionLevel: 9 }).toBuffer());
    fs.writeFileSync(P('apps/api/public/images/icons/vergo-512.png'), await at(master, 512).png({ compressionLevel: 9 }).toBuffer());
    fs.writeFileSync(P('apps/api/public/images/icons/vergo-192.png'), await at(master, 192).png({ compressionLevel: 9 }).toBuffer());

    // favicon.ico: 16/32/48 PNGs in one ICO (a 48 for Google's results page).
    const frames = [];
    for (const n of [16, 32, 48]) frames.push([n, await at(heavy, n).png({ compressionLevel: 9 }).toBuffer()]);
    const head = Buffer.alloc(6 + 16 * frames.length);
    head.writeUInt16LE(1, 2);
    head.writeUInt16LE(frames.length, 4);
    let off = head.length;
    frames.forEach(([n, buf], k) => {
      const o = 6 + 16 * k;
      head[o] = n; head[o + 1] = n;
      head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
      head.writeUInt32LE(buf.length, o + 8); head.writeUInt32LE(off, o + 12);
      off += buf.length;
    });
    fs.writeFileSync(P('apps/api/public/favicon.ico'), Buffer.concat([head, ...frames.map((f) => f[1])]));

    // The phone app (apps/mobile/app.json sets #1C1F22 behind the clear ones).
    // The store icon is opaque: iOS refuses an icon with transparency. Android
    // crops its icon to a circle 61% of the square across, so the V shrinks to
    // keep its top corners inside it; the splash shows its image whole, smaller.
    const MOBILE = 'apps/mobile/assets';
    const clearV = async (scale) => sharp(await shot(iconHtml(1024, false, { scale, clear: true }), 1024, 1024, { clear: true })).png({ compressionLevel: 9 }).toBuffer();
    fs.writeFileSync(P(`${MOBILE}/icon.png`), await at(master, 1024).removeAlpha().png({ compressionLevel: 9 }).toBuffer());
    fs.writeFileSync(P(`${MOBILE}/adaptive-icon.png`), await clearV(0.75));
    fs.writeFileSync(P(`${MOBILE}/splash-icon.png`), await clearV(0.6));
    fs.writeFileSync(P(`${MOBILE}/favicon.png`), await at(heavy, 48).removeAlpha().png({ compressionLevel: 9 }).toBuffer());

    // Share cards.
    for (const c of CARDS) {
      const png = await shot(cardHtml(c), 1200, 630);
      fs.writeFileSync(path.join(PUBLIC, 'images/og', `${c.file}.jpg`), await sharp(png).jpeg({ quality: 86, mozjpeg: true }).toBuffer());
    }
    console.log(`Built the icons and ${CARDS.length} share cards`);
  });
})().catch((e) => { console.error(e); process.exit(1); });
