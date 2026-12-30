import './lib/zodMessages'; // zod 3's wording for validation messages; before anything parses
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import Redis from 'ioredis';
import fs from 'fs';
import path from 'node:path';
import crypto from 'node:crypto';
import session from 'express-session';
import cookieParser from 'cookie-parser';
import connectPgSimple from 'connect-pg-simple';
import { assertStrongSecret, env } from './env';
import { reportConfigProblem, configProblems } from './configHealth';
import { prisma } from './prisma';
import applications from './routes/applications';
import cvAssessments from './routes/cvAssessments';
import events from './routes/events';
import { adminAuth, adminPageAuth } from './middleware/adminAuth';
import { limitJsonShape } from './middleware/jsonShape';
import auth from './routes/auth';
import contact from './routes/contact';
import contacts from './routes/contacts';
import rates from './routes/rates';
import terms from './routes/terms';
import userAuth from './routes/userAuth';
import jobs from './routes/jobs';
import jobApplications from './routes/jobApplications';
import clientAuthRoutes from './routes/clientAuth';
import adminClients from './routes/adminClients';
import quotes from './routes/quotes';
import marketplace from './routes/marketplace';
import staffBrowse from './routes/staffBrowse';
import bookings from './routes/bookings';
import mobileJobs from './routes/mobileJobs';
import mobileJobApplications from './routes/mobileJobApplications';
import mobileShifts from './routes/mobileShifts';
import staffReadiness from './routes/staffReadiness';
import staffTraining from './routes/training';
import mobileDocuments from './routes/mobileDocuments';
import mobileClient from './routes/mobileClient';
import mobileMarketplace from './routes/mobileMarketplace';
import mobileNotifications from './routes/mobileNotifications';
import { emailQueue } from './services/email/queue';
import webhooks from './routes/webhooks';
import unsubscribe from './routes/unsubscribe';
import adminScheduledEmails from './routes/adminScheduledEmails';
import adminStats from './routes/adminStats';
import adminQuotes from './routes/adminQuotes';
import adminNotifications from './routes/adminNotifications';
import adminBookings from './routes/adminBookings';
import adminStaff from './routes/adminStaff';
import adminMatching from './routes/adminMatching';
import adminRightToWork from './routes/adminRightToWork';
import adminUsers from './routes/adminUsers';
import adminCandidateGroups from './routes/adminCandidateGroups';
import adminTodos from './routes/adminTodos';
import adminToday from './routes/adminToday';
import adminDigest from './routes/adminDigest';
import { startWeeklyDigest, stopWeeklyDigest } from './services/weeklyDigest';
import adminSiteContent from './routes/adminSiteContent';
import opsApi from './routes/ops';
import opsPrint from './routes/ops/print';
import schedulingApi from './scheduling';
import { pages as documentLinkPages, api as documentLinkApi } from './routes/documentLinks';
import { sendMedia } from './site/media';
import webAuth from './routes/webAuth';
import { logger, requestLogger } from './services/logger';
import { startMemoryMonitoring, stopMemoryMonitoring } from './services/memory';
import { PROXY_HOPS, pruneExpiredSessions } from './lib/loginSecurity';
import { startSeriesFiller, stopSeriesFiller } from './ops/series';
import { startShiftReminders, stopShiftReminders } from './ops/shiftReminders';
import { startSheetSync, stopSheetSync } from './ops/sheetLinks';
import { initSentry, sentryErrorHandler, flushSentry } from './services/sentry';
import { enforceHttpsRedirect } from './utils/httpsRedirect';
import { clearRenderCaches, sendPublicHtml, renderPublicSource, versionAssetUrls, virtualAsset, PUBLIC_HTML_CACHE_CONTROL } from './lib/publicHtml';
import { builtInContent, onContentChange, startContentRefresh, withContent } from './site/store';
import { COUNT_DB_QUERIES, countSessionStore, dbQueryCount } from './lib/dbQueryCount';
import { sitemapXml } from './site/sitemap';
import { isBlogPage, renderBlogPage } from './site/blog';
import { renderView, viewRouteFor, withPageScriptHashes } from './site/view';
import { ZodError } from 'zod';

// Initialize Sentry early (before Express app)
initSentry();

const app = express();
app.disable('x-powered-by');

// LOG_DB_QUERIES=1: one line per request with the database work it caused (lib/dbQueryCount.ts).
if (COUNT_DB_QUERIES) {
  app.use((req, res, next) => {
    const before = dbQueryCount();
    res.on('finish', () => console.log(`[DB] ${req.method} ${req.originalUrl} ${res.statusCode} ${dbQueryCount() - before} queries`));
    next();
  });
}

const publicDir = path.join(process.cwd(), 'public');
const publicDirResolved = path.resolve(publicDir);

function resolvePublicFile(relPath: string) {
  // Prevent directory traversal and absolute-path resolution.
  if (!relPath || relPath.startsWith('/') || relPath.includes('\\') || relPath.includes('\0')) return null;
  const resolved = path.resolve(publicDirResolved, relPath);
  if (!resolved.startsWith(publicDirResolved + path.sep)) return null;
  return resolved;
}

type ReadinessStatus = 'ok' | 'error' | 'disabled' | 'degraded';

type ReadinessCheck = {
  status: ReadinessStatus;
  required: boolean;
  detail?: string;
  latencyMs?: number;
};

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function checkDatabaseReadiness(): Promise<ReadinessCheck> {
  const started = Date.now();
  try {
    await withTimeout(prisma.$queryRaw`SELECT 1`, 1500, 'Database readiness check');
    return { status: 'ok', required: true, latencyMs: Date.now() - started };
  } catch (error) {
    // The driver's message can name the database host, and this page is public.
    logger.error({ err: error }, 'Database readiness check failed');
    return {
      status: 'error',
      required: true,
      latencyMs: Date.now() - started,
      detail: 'Database readiness check failed',
    };
  }
}

function checkEmailQueueReadiness(): ReadinessCheck {
  if (!env.emailQueueEnabled) {
    return { status: 'disabled', required: false, detail: 'EMAIL_QUEUE_ENABLED is false' };
  }
  if (!env.redisUrl) {
    return {
      status: 'error',
      required: true,
      detail: 'REDIS_URL is required when EMAIL_QUEUE_ENABLED is true',
    };
  }
  if (!emailQueue.isAvailable()) {
    return {
      status: 'error',
      required: true,
      detail: 'Email queue is enabled but unavailable',
    };
  }
  return { status: 'ok', required: true };
}

function checkS3Readiness(): ReadinessCheck {
  if (env.s3Configured) return { status: 'ok', required: false };
  return {
    status: 'degraded',
    required: false,
    detail: 'S3 is not fully configured (upload/CV endpoints unavailable)',
  };
}

function checkResendReadiness(): ReadinessCheck {
  if (env.resendConfigured) return { status: 'ok', required: false };
  return {
    status: 'degraded',
    required: false,
    detail: 'RESEND_API_KEY is missing (email sending unavailable)',
  };
}

/**
 * CSP hashes for the inline <script> blocks in the static pages — the JSON-LD
 * that carries our structured data to search engines.
 *
 * These are computed at boot from the files actually on disk rather than
 * hardcoded. A hash covers the script body byte for byte, so a hardcoded list
 * goes stale the moment anyone reformats a block or a checkout rewrites line
 * endings, and the only symptom is structured data silently vanishing from
 * search results. Scanning at startup means the header always matches what we
 * serve.
 */
function collectInlineScriptHashes(dir: string): string[] {
  const hashes = new Set<string>();
  // Inline only: the negative lookahead skips anything carrying a src=.
  const scriptPattern = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi;

  const walk = (current: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.html')) continue;

      let source: string;
      try {
        // Hash the page as served, shared blocks and tokens filled in.
        source = renderPublicSource(fs.readFileSync(full, 'utf8'), full, dir);
      } catch {
        continue;
      }

      let match: RegExpExecArray | null;
      scriptPattern.lastIndex = 0;
      while ((match = scriptPattern.exec(source))) {
        const body = match[1];
        if (!body.trim()) continue;
        hashes.add(`'sha256-${crypto.createHash('sha256').update(body, 'utf8').digest('base64')}'`);
      }
    }
  };

  walk(dir);
  return [...hashes];
}

const inlineScriptHashes = collectInlineScriptHashes(publicDir);

// Site content (rates, reviews, FAQs, seasonal promos) comes from the database
// through an in-memory copy; a change drops the rendered-page caches. The test
// suites run on the built-in defaults. The first load starts here, and
// startServer() waits on it (up to 5 seconds) before listening.
onContentChange(clearRenderCaches);
const contentLoaded = process.env.NODE_ENV !== 'test' ? startContentRefresh() : Promise.resolve();

function buildJobPageCspHeader(nonce: string) {
  // Job pages include dynamic JSON-LD. Use a nonce-based CSP for these routes only.
  const nonceToken = `'nonce-${nonce}'`;
  const parts = [
    `default-src 'self'`,
    `base-uri 'self'`,
    `frame-ancestors 'none'`,
    `object-src 'none'`,
    `img-src 'self' data: https:`,
    `script-src 'self' https://www.googletagmanager.com ${nonceToken}`,
    `style-src 'self' 'unsafe-inline'`,
    `font-src 'self' data:`,
    `connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://stats.g.doubleclick.net`,
  ];
  return parts.join('; ');
}

// Behind Fly, req.ip is the visitor (lib/loginSecurity.ts, PROXY_HOPS).
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', PROXY_HOPS);
}
app.use(enforceHttpsRedirect({
  nodeEnv: env.nodeEnv,
  webOrigin: env.webOrigin,
  canonicalHost: 'vergoltd.com',
  redirectHosts: ['www.vergoltd.com'],
  allowedHosts: ['vergo-app.fly.dev'],
}));

// Only vergoltd.com should be in search results. vergo-app.fly.dev serves the
// same pages and stays usable for checks, but is marked noindex so it never
// competes with the real domain. Admin and login pages are noindex everywhere;
// robots.txt only asks crawlers not to fetch them, which doesn't stop a linked
// URL being listed.
const INDEXABLE_HOST = 'vergoltd.com';
app.use((req, res, next) => {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  // /plan is a visitor's own Call Sheet, rebuilt from its link: never indexed.
  if (host !== INDEXABLE_HOST || /^\/(admin|login|ops)/i.test(req.path) || req.path === '/plan') {
    res.setHeader('X-Robots-Tag', 'noindex');
  }
  next();
});
// Security headers
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      frameSrc: ["'self'", "https:"],
      objectSrc: ["'none'"],
      imgSrc: ["'self'", "data:", "https:"],
      // No 'unsafe-inline' scripts. JSON-LD blocks are allowed via hashes
      // computed from the served files at boot (see collectInlineScriptHashes).
      scriptSrc: ["'self'", "https://www.googletagmanager.com", ...inlineScriptHashes],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'", "data:"],
      connectSrc: ["'self'", "https://*.google-analytics.com", "https://*.analytics.google.com", "https://*.googletagmanager.com", "https://stats.g.doubleclick.net"]
    }
  },
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true
  },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  xContentTypeOptions: true,
  xFrameOptions: { action: 'deny' }
}));

const allowedCorsOrigins = Array.from(new Set([
  env.webOrigin,
  'https://vergo-app.fly.dev',
  ...(env.nodeEnv === 'production'
    ? []
    : [`http://localhost:${env.port}`, 'http://localhost:8080']),
]));

// Performance headers
app.use((_req, res, next) => {
  res.setHeader('X-DNS-Prefetch-Control', 'on');
  res.setHeader('Connection', 'keep-alive');
  next();
});

// Browser features no page uses, switched off (helmet doesn't send this).
// Only names browsers recognise: an unknown one (the retired interest-cohort)
// logs a warning in the console on every page.
const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()';
app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
  next();
});

// CORS — must include your frontend origin + localhost for dev
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (allowedCorsOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true
}));

// Gzip compression for all responses
app.use(compression());

// Global rate limiter (Redis-backed in production, memory fallback in dev)
// Off under test: the smoke suite walks every legacy redirect from one address,
// three requests apiece, which alone runs past 120 a minute.
// Stylesheets, scripts, fonts and images don't count: one page pulls in ten or
// more, so a visitor clicking through the gallery, or a phone network putting
// many people behind one address, could run through 120 on files alone and get
// broken images. The pages themselves and every API call still count.
const STATIC_ASSET = /\.(?:css|js|woff2?|png|jpe?g|gif|webp|avif|svg|ico)$/i;
const isStaticAsset = (req: express.Request) =>
  (req.method === 'GET' || req.method === 'HEAD') && !req.path.startsWith('/api') && STATIC_ASSET.test(req.path);
const rateLimitOptions: Parameters<typeof rateLimit>[0] = {
  windowMs: 60_000,
  max: 120,
  skip: (req) =>
    process.env.NODE_ENV === 'test' || isStaticAsset(req),
};
if (env.redisUrl) {
  try {
    const rateLimitRedis = new Redis(env.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });
    rateLimitRedis.connect().catch(() => {
      console.warn('[RATE-LIMIT] Redis unavailable, falling back to memory store');
    });
    rateLimitOptions.store = new RedisStore({
      sendCommand: (command: string, ...args: string[]) => rateLimitRedis.call(command, ...args) as any
    });
    console.log('[RATE-LIMIT] Using Redis store');
  } catch {
    console.warn('[RATE-LIMIT] Redis init failed, using memory store');
  }
} else {
  console.log('[RATE-LIMIT] No REDIS_URL, using memory store');
}
app.use(rateLimit(rateLimitOptions));

// Structured request logging
app.use(requestLogger());

// Webhooks must receive the raw body for signature verification.
// Keep this before express.json() so signature checks use the unparsed payload.
app.use('/api/v1/webhooks', webhooks);

// Body parsing. Most requests are a form's worth of JSON, so the default is
// 512kb: the longest text any route takes is a 60,000-character Ops document
// template. It was 5mb for every route until November 2026. Only these routes
// take files (base64 in JSON, or a backup as one long string), and each may
// send what its own check allows plus the encoding. The CV upload is the only
// public one; the document-link upload needs a worker's secure link token.
const LARGE_JSON_ROUTES: Array<[string, string]> = [
  ['/api/v1/applications/direct-upload', '16mb'], // a CV up to 10MB
  ['/api/applications/direct-upload', '16mb'],
  ['/api/v1/admin/site-content/photos', '17mb'], // a 12MB photo is ~16MB encoded
  ['/api/v1/admin/right-to-work', '14mb'], // a document up to 10MB
  ['/api/v1/document-links/:token/requests/:requestId/files', '15mb'], // a worker's document up to 10MB, through their secure link
  ['/api/v1/applications/:id/email', '5mb'], // an attachment up to 3MB
  ['/api/applications/:id/email', '5mb'],
  ['/api/v1/user/profile/avatar', '2mb'], // a photo up to 1MB
  ['/api/v1/web/worker/profile/avatar', '2mb'],
  ['/api/v1/ops/payroll-history/import', '5mb'], // a CSV up to 2,000,000 characters
  ['/api/v1/ops/staff-pay/import', '5mb'], // the same
  ['/api/v1/ops/legacy-import', '12mb'], // a desktop backup up to 4,500,000 characters
  ['/api/v1/scheduling/restore', '12mb'], // the same, up to 5,000,000
];
for (const [route, limit] of LARGE_JSON_ROUTES) app.use(route, express.json({ limit }));
app.use(express.json({ limit: '512kb' }));
app.use(express.urlencoded({ extended: true }));
// Long lists are refused before any route validates them (see middleware/jsonShape.ts).
app.use(limitJsonShape);
app.use(cookieParser()); // required for the CSRF double-submit cookie check

// Session configuration
//
// A bad SESSION_SECRET no longer stops the server. An ephemeral random secret is
// cryptographically sound — it just does not survive a restart, so admins get logged
// out — and that is a far better outcome than refusing to serve the public site at
// all. The problem is recorded and surfaced on /health/ready.
let sessionSecretProblem: string | null = null;

// Trimmed: a whitespace-only value is "set" as far as the host is concerned but useless here.
let SESSION_SECRET = process.env.SESSION_SECRET?.trim();
if (!SESSION_SECRET) {
  if (env.nodeEnv === 'production') {
    sessionSecretProblem = 'SESSION_SECRET is missing or empty';
  }
  if (env.nodeEnv === 'test') {
    // Stable value for deterministic tests.
    SESSION_SECRET = 'test-only-secret';
  } else {
    // Avoid a predictable default in non-production environments that might still be internet-accessible.
    SESSION_SECRET = crypto.randomBytes(32).toString('hex');
    if (!sessionSecretProblem) {
      console.warn('[SECURITY] SESSION_SECRET not set; using ephemeral random secret (sessions will reset on restart)');
    }
  }
} else if (env.nodeEnv !== 'test') {
  try {
    assertStrongSecret('SESSION_SECRET', SESSION_SECRET);
  } catch (err) {
    sessionSecretProblem = err instanceof Error ? err.message : String(err);
    SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  }
}

reportConfigProblem('SESSION_SECRET', sessionSecretProblem);
if (sessionSecretProblem) {
  console.error(
    `[SECURITY] ${sessionSecretProblem}. Falling back to an ephemeral secret: sessions ` +
    'will not survive a restart and admins will be logged out. The public site is unaffected.'
  );
}

const PgSession = connectPgSimple(session);
const dbUsesSsl = /sslmode=require/i.test(env.dbUrl);
const allowInsecureSessionStoreSsl = process.env.SESSION_STORE_SSL_REJECT_UNAUTHORIZED === 'false';

if (dbUsesSsl && allowInsecureSessionStoreSsl) {
  if (env.nodeEnv === 'production') {
    throw new Error('[SECURITY] SESSION_STORE_SSL_REJECT_UNAUTHORIZED=false is not permitted in production — TLS certificate verification must be enabled');
  }
  console.warn('[SECURITY] SESSION_STORE_SSL_REJECT_UNAUTHORIZED=false disables TLS certificate verification for the session store');
}

const sessionStoreSsl = dbUsesSsl
  ? allowInsecureSessionStoreSsl
    ? { rejectUnauthorized: false }
    : { rejectUnauthorized: true }
  : false;

const sessionStore = env.nodeEnv === 'test'
  ? new session.MemoryStore()
  : new PgSession({
    conString: env.dbUrl,
    tableName: 'user_sessions',
    createTableIfMissing: true,
    ssl: sessionStoreSsl,
    // Disabled: the default 15-minute prune timer runs a DB query around the clock,
    // which keeps the Neon compute endpoint from ever hitting its scale-to-zero idle
    // window. Expired rows go once at each start instead (pruneExpiredSessions).
    pruneSessionInterval: false,
    // No UPDATE on every request that leaves the session unchanged. The cookie is
    // only re-sent when the session is saved, so a touch kept the row alive past
    // the cookie for nothing. Activity is saved at most once a minute instead
    // (middleware/sessionActivity.ts), which moves both the row's expiry and the cookie.
    disableTouch: true,
  });
if (COUNT_DB_QUERIES) countSessionStore(sessionStore);

const loadSession = session({
  name: 'vergo.sid',
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  store: sessionStore,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 1000 * 60 * 60 * 2 // 2 hours
  }
});
// Not for stylesheets, scripts and images: none of them looks at who is signed
// in, and loading the session cost a database read for each one, on every page,
// for anyone logged in. Pages behind a login refuse a request with no session.
app.use((req, res, next) => (isStaticAsset(req) ? next() : loadSession(req, res, next)));

// Healthcheck
// Liveness. Deliberately always 200 while the process is serving: fly.toml wires
// its http_service check here, so returning non-200 for a config problem would pull
// the machine out of rotation and cause the very outage the degraded modes avoid.
app.get('/health', (_, res) => {
  const problems = configProblems();
  res.json(problems.length ? { ok: true, degraded: true, config: problems } : { ok: true });
});

// Readiness. Reports 503 when the service is running in a degraded mode. Nothing in
// fly.toml checks this — it is for monitoring and for a deploy gate you opt into.
app.get('/health/ready', (_, res) => {
  const problems = configProblems();
  if (problems.length) {
    return res.status(503).json({ ok: false, degraded: true, config: problems });
  }
  res.json({ ok: true });
});

// Readiness check for deploy/orchestrator probes.
app.get('/readyz', async (_req, res) => {
  const checks = {
    database: await checkDatabaseReadiness(),
    emailQueue: checkEmailQueueReadiness(),
    s3: checkS3Readiness(),
    resend: checkResendReadiness(),
  };

  const requiredFailed = Object.values(checks).some((check) => check.required && check.status === 'error');
  const degraded = Object.values(checks).some((check) => !check.required && check.status === 'degraded');

  const status = requiredFailed ? 'not_ready' : degraded ? 'degraded' : 'ok';
  const ok = !requiredFailed;

  const payload = {
    ok,
    status,
    timestamp: new Date().toISOString(),
    checks,
  };

  return res.status(ok ? 200 : 503).json(payload);
});

// Auth endpoints
app.use('/api/v1/auth', auth);
app.use('/api/v1/web', webAuth);

// Contact form endpoints
app.use('/api/v1/contact', contact);
app.use('/api/v1/contacts', contacts);
app.use('/api/v1/rates', rates);
app.use('/api/v1/terms', terms);

app.use('/api/v1/jobs', jobs);

// Protect admin.html BEFORE static middleware
app.get([
  '/admin',
  '/admin-staff',
  '/admin-staff-pay',
  '/admin-staff-profile',
  '/admin-pay-run',
  '/admin-payroll-history',
  '/admin-hours',
  '/admin-training',
  '/admin-clients',
  '/admin-jobs',
  '/admin-job-applications',
  '/admin-screening',
  '/admin-todo',
  '/admin-today',
  '/admin-bookings',
  '/admin-quotes',
  '/admin-requests',
  '/admin-comms',
  '/admin-settings',
  '/admin-site-content',
  '/admin-sheets',
], adminPageAuth, (req, res) => {
  const fileByPath: Record<string, string> = {
    '/admin': 'admin.html',
    '/admin-staff': 'admin-staff.html',
    '/admin-staff-pay': 'admin-staff-pay.html',
    '/admin-staff-profile': 'admin-staff-profile.html',
    '/admin-pay-run': 'admin-pay-run.html',
    '/admin-payroll-history': 'admin-payroll-history.html',
    '/admin-hours': 'admin-hours.html',
    '/admin-training': 'admin-training.html',
    '/admin-clients': 'admin-clients.html',
    '/admin-jobs': 'admin-jobs.html',
    '/admin-job-applications': 'admin-job-applications.html',
    '/admin-screening': 'admin-screening.html',
    '/admin-todo': 'admin-todo.html',
    '/admin-today': 'admin-today.html',
    '/admin-bookings': 'admin-bookings.html',
    '/admin-quotes': 'admin-quotes.html',
    '/admin-requests': 'admin-requests.html',
    '/admin-comms': 'admin-comms.html',
    '/admin-settings': 'admin-settings.html',
    '/admin-site-content': 'admin-site-content.html',
    '/admin-sheets': 'admin-sheets.html',
  };
  const file = fileByPath[req.path] ?? 'admin.html';
  // Like /ops below: every script and stylesheet link is stamped with its
  // content hash, so a deploy reaches every open browser and no page needs a
  // hand-kept ?v= number.
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(versionAssetUrls(fs.readFileSync(path.join(publicDir, file), 'utf8'), publicDir));
});

// VERGO Ops: the internal operations console. One page, hash-routed, plus
// print pages for issued documents. Same admin session as the rest of admin.
// The file is admin-ops.html so the admin page checks cover it; its own URL
// goes to /ops rather than letting the static handler serve it.
// Its scripts and styles are stamped with a content hash (they're cached as
// immutable), so a deploy can't leave a browser on last week's admin-ops.js.
app.get(['/ops', '/ops/'], adminPageAuth, (_req, res) => {
  const html = versionAssetUrls(fs.readFileSync(path.join(publicDir, 'admin-ops.html'), 'utf8'), publicDir);
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(html);
});
app.get(['/admin-ops', '/admin-ops.html'], (_req, res) => res.redirect(302, '/ops'));

// VERGO Scheduling: the desktop admin tool (Documents/vergo_admin) on the web,
// its exact screens, built from apps/scheduling into public/scheduling.
// Separate from Ops; same admin session. Its hashed assets are served by the
// static handler; the page itself only through here, behind the login.
app.get(['/scheduling', '/scheduling/', '/scheduling/index.html'], adminPageAuth, (req, res) => {
  if (req.path !== '/scheduling/') return res.redirect(302, '/scheduling/');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(publicDir, 'scheduling', 'index.html'));
});
app.use('/ops/print', adminPageAuth, opsPrint);
// Workers' and clients' secure document links: the token is the credential,
// scoped to one worker or one client (see routes/documentLinks.ts).
app.use('/d', documentLinkPages);
app.use('/api/v1/document-links', documentLinkApi);

// Admin pages that were removed: a bookmark lands on the Inbox.
app.get(['/admin-analytics', '/admin-marketplace'], (_req, res) => res.redirect(302, '/admin-today'));

// The website's staff pages read shifts on their session; same router as the app.
app.use('/api/v1/user/shifts', mobileShifts);
app.use('/api/v1/user/documents', mobileDocuments);
app.use('/api/v1/user/readiness', staffReadiness);
app.use('/api/v1/user/training', staffTraining);
app.use('/api/v1/user', userAuth);

// Applications API. CV assessments first: /cv-assessments/* isn't an application id.
app.use('/api/v1/applications', cvAssessments);
app.use('/api/v1/applications', applications);
// Legacy join-our-team form endpoint
app.use('/api/applications', applications);

// Admin "Events" tab API
app.use('/api/v1/events', events);

// Job applications (must be before static)
app.use('/api/v1/job-applications', jobApplications);

// Admin clients (must be before static)
app.use('/api/v1/admin/clients', adminClients);

// Quotes
app.use('/api/v1/quotes', quotes);
app.use('/api/quote', quotes);

// Client auth routes
app.use('/api/v1/client', clientAuthRoutes);
app.use('/api/v1/clients', clientAuthRoutes);

// Marketplace (public + client-authenticated)
app.use('/api/v1/marketplace', marketplace);
app.use('/api/v1/staff', staffBrowse);

// Bookings (client-authenticated)
app.use('/api/v1/bookings', bookings);

// Mobile app endpoints (JWT)
app.use('/api/v1/mobile/jobs', mobileJobs);
app.use('/api/v1/mobile/job-applications', mobileJobApplications);
app.use('/api/v1/mobile/shifts', mobileShifts);
app.use('/api/v1/mobile/documents', mobileDocuments);
app.use('/api/v1/mobile/training', staffTraining);
app.use('/api/v1/client/mobile', mobileClient);
app.use('/api/v1/client/mobile', mobileMarketplace);

// Mobile push notifications
app.use('/api/v1/notifications', mobileNotifications);
app.use('/api/v1/mobile/notifications', mobileNotifications);

// Unsubscribe management
app.use('/api/v1/unsubscribe', unsubscribe);

// Admin: scheduled emails management
app.use('/api/v1/admin/scheduled-emails', adminScheduledEmails);

// Admin: stats, quotes, notifications, bookings
app.use('/api/v1/admin/stats', adminStats);
app.use('/api/v1/admin/today', adminToday);
app.use('/api/v1/admin/quotes', adminQuotes);
app.use('/api/v1/admin/notifications', adminNotifications);
app.use('/api/v1/admin/bookings', adminBookings);
app.use('/api/v1/admin/staff', adminStaff);
app.use('/api/v1/admin/matching', adminMatching);
app.use('/api/v1/admin/right-to-work', adminRightToWork);
app.use('/api/v1/admin/users', adminUsers);
app.use('/api/v1/admin/candidate-groups', adminCandidateGroups);
app.use('/api/v1/admin/todos', adminTodos);
app.use('/api/v1/admin/weekly-digest', adminDigest);
app.use('/api/v1/admin/site-content', adminSiteContent);
app.use('/api/v1/ops', opsApi);
app.use('/api/v1/scheduling', schedulingApi);

// Photos uploaded in admin Site content (S3, or uploads/ in development).
app.get('/media/site/:file', (req, res, next) => {
  sendMedia(req.params.file, res).catch(next);
});

// Legacy cleanup (must be before static)

/**
 * Pages that used to be public and are still in search results or old emails.
 * Each goes straight to its closest current page in one hop. When a new page
 * replaces one of these targets, repoint the entry here rather than adding a
 * redirect on the old target, or it becomes a chain.
 */
export const LEGACY_REDIRECTS: Record<string, string> = {
  // Staff earnings came off the staff pages on 26 Nov 2026; early pay moved to My shifts.
  '/staff/earnings': '/staff/shifts',
  '/hire-us': '/hire',
  '/hire-staff': '/hire',
  // Prices came off /hire on 30 Dec 2026: /book gives each role's rate.
  '/rates': '/book',
  '/pricing': '/book',
  '/quote': '/book',
  '/about-us': '/about',
  '/our-story': '/about',
  '/faq': '/hire',
  '/contact': '/message',
  '/staff-roles': '/hire',
  '/browse-staff': '/hire',

  // Old per-role and per-occasion landing pages, removed 2026-08-01. Those
  // with a service page (site/servicePages.ts, SEO Run 1, Dec 2026) land on it
  // in one hop; the rest have no closer target than /hire.
  '/waiting-staff-london': '/hire/waiting-staff',
  '/temporary-bar-staff-london': '/hire/bar-staff',
  '/kitchen-porters-london': '/hire/kitchen-porters',
  '/wedding-staff-london': '/hire/private-parties',
  '/weddings': '/hire/private-parties',
  '/wedding': '/hire/private-parties',
  '/front-of-house-staff-london': '/hire#front-of-house',
  '/corporate-event-staff-london': '/hire/corporate-events',
  '/event-chefs-london': '/hire#event-chefs',
  '/festival-staff-london': '/hire',
  '/event-staffing-agency-london': '/hire',
  '/hospitality-staffing-agency-london': '/hire',
  '/blog/event-staffing-costs-london-2026': '/book',

  // Old blog posts, all removed. Two still show in Google as "VERGO Events"
  // with £17-30 pricing; they used to answer 410, which leaves the listing up.
  '/blog/event-staffing-costs-london-2024': '/book',
  '/blog/how-to-hire-bartenders-london': '/hire/bar-staff',
  '/blog/bartender-to-guest-ratio': '/hire/bar-staff',
  '/blog/corporate-event-planning-checklist': '/hire/corporate-events',
  '/blog/questions-to-ask-staffing-agency': '/hire',
  '/blog/how-vergo-books-a-night': '/hire',
  '/blog/what-event-staff-cost-in-london': '/book',
  '/blog/social-proof-components': '/blog',

  // The seasonal pages lived under /events before /special-events.
  '/events': '/special-events/christmas',
  '/events/christmas': '/special-events/christmas',

  // The site cut down to one way to book, 30 Nov 2026. Every booking form
  // became /book; full events became a section of /hire; the seasonal hub,
  // which only listed Christmas and New Year's Eve, goes to Christmas.
  '/enquire': '/book',
  '/hire/quote': '/book',
  '/book-an-event': '/hire',
  '/special-events': '/special-events/christmas',

  // Taken off by the owner, 30 Dec 2026.
  '/hire/weddings': '/hire/private-parties',
  '/special-events/new-years-eve': '/book',

  // The role and occasion pages, folded into /hire the same day: a role lands
  // on its card, an occasion on the page. Waiting staff, bar staff, kitchen
  // porters, production catering, corporate events and private parties came back
  // as service pages in December (site/servicePages.ts), so they serve, not redirect.
  '/hire/front-of-house': '/hire#front-of-house',
  '/hire/event-chefs': '/hire#event-chefs',
  '/hire/cleaners': '/hire#cleaners',
  '/hire/security': '/hire#security',

  // Worker side. /apply still shows in search describing self-employed work.
  '/apply': '/work/apply',
  '/jobs': '/work',
  '/job-detail': '/work',
  '/user-login': '/staff/login',
  '/user-register': '/work',
  '/user-dashboard': '/staff',
  '/dashboard-worker': '/staff',
  // Password reset links in emails sent before the staff pages existed.
  '/reset-password': '/staff/set-password',
  '/onboarding': '/work',

  // Client portal, removed with the web portal.
  '/client-login': '/hire',
  '/client-register': '/hire',
  '/client-dashboard': '/hire',
  '/dashboard-client': '/hire',
  '/post-job': '/hire',
  '/portal-login': '/',

  // Photo gallery, removed 2026-09-24.
  '/gallery': '/',
};

for (const [from, to] of Object.entries(LEGACY_REDIRECTS)) {
  app.get([from, `${from}.html`], (req, res) => {
    const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    // A target with a #section keeps the query string before the hash.
    const hash = to.indexOf('#');
    res.redirect(301, hash < 0 ? to + qs : to.slice(0, hash) + qs + to.slice(hash));
  });
}

// Job alert emails link to /jobs/<id>; there are no public job pages now.
app.get('/jobs/:id', (_req, res) => {
  res.redirect(301, '/work');
});

app.use((req, res, next) => {
  if (req.path.endsWith('.bak')) {
    return res.status(404).send('Not found');
  }
  return next();
});

// Canonicalise SEO pages: redirect .html -> clean URLs (keep querystring).
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (!req.path.endsWith('.html')) return next();

  // Only redirect known pages: an HTML file in public/, or a page that has
  // moved to a template (its old /<page>.html URL still has links pointing at it).
  const clean = req.path === '/index.html' ? '/' : req.path.replace(/\.html$/, '');
  const relPath = req.path.replace(/^\//, '');
  const filePath = resolvePublicFile(relPath);
  const isFile = Boolean(filePath && fs.existsSync(filePath));
  if (!isFile && !viewRouteFor(clean) && !isBlogPage(clean)) return next();

  const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  return res.redirect(301, clean + qs);
});

// Canonicalise trailing slashes: /hire/ -> /hire. Without this the slashed form
// 404s, so an inbound link that picked up a slash is a dead end rather than the
// page it meant. Only paths that resolve to a real public page redirect, which
// keeps API routes and asset directories out of it.
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path === '/' || !req.path.endsWith('/')) return next();

  const clean = req.path.replace(/\/+$/, '');
  const filePath = resolvePublicFile(clean.replace(/^\//, '') + '.html');
  const isFile = Boolean(filePath && fs.existsSync(filePath));
  if (!isFile && !viewRouteFor(clean) && !isBlogPage(clean)) return next();

  const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  return res.redirect(301, clean + qs);
});

// Server-rendered pages (views/pages/*.eta). Checked before the HTML files so
// a migrated page is always the template, never a stale copy on disk.
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const route = viewRouteFor(req.path);
  if (!route) return next();
  try {
    // /message?context=Regular staff draws the regular brief (website brief, 23 Dec 2026). A label, never personal data.
    const extra = route.path === '/message' && typeof req.query.context === 'string'
      ? { messageContext: req.query.context.replace(/[^\w\s'·-]/g, '').trim().slice(0, 60) }
      : {};
    const html = versionAssetUrls(renderView(route.view, { path: route.path }, extra), publicDir);
    withPageScriptHashes(res, html);
    res.setHeader('Cache-Control', PUBLIC_HTML_CACHE_CONTROL);
    res.type('html').send(html);
  } catch (err) {
    // Most likely stored content the template can't take: serve the page from
    // the built-in content instead, uncached, so it's back as soon as it's fixed.
    logger.error({ err, path: req.path }, 'Page failed to render; serving it from the built-in content');
    try {
      const html = versionAssetUrls(withContent(builtInContent(), () => renderView(route.view, { path: route.path })), publicDir);
      withPageScriptHashes(res, html);
      res.setHeader('Cache-Control', 'no-store');
      res.type('html').send(html);
    } catch (fallbackErr) {
      next(fallbackErr);
    }
  }
});

/** The branded 500 page, from the built-in content; plain text if even that fails. */
function sendErrorPage(res: express.Response): void {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const html = versionAssetUrls(withContent(builtInContent(), () => renderView('500', { path: '/500' })), publicDir);
    withPageScriptHashes(res, html);
    res.status(500).type('html').send(html);
  } catch {
    res.status(500).type('text/plain').send('Something went wrong. Please try again in a minute.');
  }
}

// The blog: /blog and /blog/<slug>, rendered from content/blog/*.md.
app.get(['/blog', '/blog/:slug'], (req, res, next) => {
  try {
    const page = renderBlogPage(req.path.replace(/\/+$/, ''));
    if (!page) return next();
    const html = versionAssetUrls(page, publicDir);
    withPageScriptHashes(res, html);
    res.setHeader('Cache-Control', PUBLIC_HTML_CACHE_CONTROL);
    res.type('html').send(html);
  } catch (err) {
    next(err);
  }
});

// Canonical homepage (the page itself is views/pages/index.eta, served above)
app.get('/index', (_req, res) => res.redirect(301, '/'));

// Static frontend (last)
// Clean URLs - serve .html files without extension
app.use((req, _res, next) => {
  // Skip API routes and root
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path.startsWith('/api') || req.path === '/') {
    return next();
  }

  // Check if .html file exists for this path
  const relPath = req.path.replace(/^\//, '');
  if (!relPath || relPath.endsWith('/')) return next();

  const htmlRelPath = relPath + '.html';
  const htmlPath = resolvePublicFile(htmlRelPath);
  if (!htmlPath) return next();

  if (fs.existsSync(htmlPath)) {
    const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    req.url = req.path + '.html' + qs;
  }
  next();
});

// Pages go out with their stylesheet and script URLs content-hashed, which is
// what lets the static handler below cache those files for a year.
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (!req.path.endsWith('.html')) return next();
  const htmlPath = resolvePublicFile(req.path.replace(/^\//, ''));
  if (!htmlPath || !sendPublicHtml(res, htmlPath, publicDir)) return next();
});

// Built from config/pricing.ts at runtime, so it can never disagree with the
// pages (see site/render.ts). Cached like any versioned script.
// Built on request from the page list and blog posts, with lastmod following
// database edits too (see site/sitemap.ts).
app.get('/sitemap.xml', (_req, res) => {
  res.type('application/xml');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(sitemapXml());
});

app.get('/vergo-site-config.js', (req, res) => {
  const asset = virtualAsset('/vergo-site-config.js');
  if (!asset) return res.status(404).end();
  res.type('application/javascript');
  res.setHeader('Cache-Control', req.query.v === asset.hash ? 'public, max-age=31536000, immutable' : 'public, no-cache');
  res.send(asset.body);
});

app.use(express.static(publicDir, {
  extensions: ['html'],
  maxAge: '7d',
  setHeaders: (res, filePath) => {
    const rel = path.relative(publicDir, filePath).split(path.sep).join('/');
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', PUBLIC_HTML_CACHE_CONTROL);
    } else if (rel === 'sitemap.xml' || rel === 'robots.txt') {
      // Short, so a new page or a robots change reaches crawlers within minutes.
      res.setHeader('Cache-Control', 'public, max-age=300');
    } else if (filePath.match(/\.(css|js|png|jpg|jpeg|gif|svg|webp|avif)$/) && res.req.query.v) {
      // Requested through a page's ?v=<content hash> URL (see lib/publicHtml.ts).
      // Any edit changes the hash and so the URL, so this copy never goes stale.
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (filePath.match(/\.(css|js)$/)) {
      // Unversioned URLs (a script loaded by another script, a page cached
      // before versioning) carry no content hash, so a long max-age let a phone keep last
      // week's stylesheet against this week's HTML — which is how the new mobile
      // nav rendered as a broken, unstyled toggle for returning visitors.
      // no-cache still caches; it just revalidates, and the ETag makes that a 304.
      res.setHeader('Cache-Control', 'public, no-cache');
    } else if (filePath.match(/\.(png|jpg|jpeg|gif|ico|svg|webp|woff|woff2)$/)) {
      // The share cards (images/og) are rebuilt in place under fixed names by
      // design/brand/build-brand.js when a page's wording changes, so they
      // revalidate, as the stylesheets above do: a long max-age once kept the
      // old favicon on returning visitors' tabs for a week. Photographs are
      // never swapped like that, so they keep the long max-age. A new cut of a
      // font would get a new file name, so fonts are cached for a year.
      const isShareCard = rel.startsWith('images/og/');
      res.setHeader(
        'Cache-Control',
        isShareCard ? 'public, no-cache'
          : rel.startsWith('fonts/') ? 'public, max-age=31536000, immutable'
          : 'public, max-age=604800'
      );
    }
  }
}));

// 404 handler (after static)
app.use((req, res) => {
  const isApiRequest = req.path === '/api' || req.path.startsWith('/api/');
  if (!isApiRequest) {
    try {
      // views/pages/404.eta, with the shared header and footer.
      const html = versionAssetUrls(renderView('404', { path: '/404' }), publicDir);
      withPageScriptHashes(res, html);
      return res.status(404).type('html').send(html);
    } catch {
      return res.status(404).type('text/html').send('Page Not Found');
    }
  }
  res.status(404).json({ error: 'Not found' });
});

// Sentry error handler (captures errors before general handler)
app.use(sentryErrorHandler());

// Error handler (must be last)
app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // The body parsers' own refusals: the client's mistake, not a server error.
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ ok: false, error: 'Request too large' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, error: 'Invalid JSON' });
  }
  if (err instanceof ZodError) {
    logger.warn({ err }, 'Request validation failed');
    return res.status(400).json({
      error: 'Invalid request',
      ...(env.nodeEnv !== 'production' && { details: err.issues }),
    });
  }
  logger.error({ err }, 'Unhandled error');
  if (res.headersSent) return;
  // A visitor's page load gets the branded page; API callers keep the JSON.
  if (req.method === 'GET' && !req.path.startsWith('/api/') && req.accepts(['html', 'json']) === 'html') {
    return sendErrorPage(res);
  }
  res.status(500).json({ error: 'Internal server error' });
});

const PORT = Number(process.env.PORT) || 3000;

// Initialize services and start server
async function startServer() {
  // Initialize email queue (gracefully handles missing Redis)
  await emailQueue.initialize();
  startMemoryMonitoring();
  startSeriesFiller();
  startShiftReminders();
  startSheetSync();
  startWeeklyDigest();
  void pruneExpiredSessions();

  // A new machine's first visitors get the site content from the database,
  // not the built-in defaults. If the database is slow or down this gives up
  // after 5 seconds and serves the defaults until the copy arrives.
  await contentLoaded;

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`✅ Server listening on 0.0.0.0:${PORT}`);
  });

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`\n${signal} received, shutting down gracefully...`);

    server.close(async () => {
      logger.info('HTTP server closed');

      // Shutdown services
      stopMemoryMonitoring();
      stopSeriesFiller();
      stopShiftReminders();
      stopSheetSync();
      stopWeeklyDigest();
      await emailQueue.shutdown();
      await flushSentry();

      logger.info('All services shut down');
      process.exit(0);
    });

    // Force exit after 30 seconds
    setTimeout(() => {
      console.error('Forced shutdown after timeout');
      process.exit(1);
    }, 30000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

if (env.nodeEnv !== 'test') {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default app;
