/**
 * The pages a worker or client opens from their secure document link.
 *
 *   GET  /d/:token                       the worker pack or the client's Terms
 *   GET  /d/:token/doc/:docId            one document, printable / save as PDF
 *   GET  /api/v1/document-links/:token   the same, as JSON
 *   POST /api/v1/document-links/:token/kid/:docId/acknowledge
 *   POST /api/v1/document-links/:token/agreement/:docId/accept
 *   POST /api/v1/document-links/:token/terms/:docId/accept
 *
 * The token is the only credential: 32 random bytes, stored as a SHA-256
 * hash, expiring after 30 days, revocable in Ops. A link is bound to one
 * worker or one client, and every document id is looked up together with
 * that subject, so changing an id in the URL can never reach anyone else's
 * documents (it is a 404, the same as a document that does not exist).
 * If a worker is also signed in to the VERGO site as themselves, that
 * identity is recorded with their agreement.
 */

import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { DocumentLink } from '@prisma/client';
import { prisma } from '../prisma';
import { resolveLink, acknowledgeKid, acceptAgreement, acceptClientTerms, type AcceptanceEvidence } from '../ops/documentService';
import { AGREEMENT_STATEMENT, CLIENT_TERMS_STATEMENT, KID_ACKNOWLEDGEMENT, OPT_OUT_STATEMENT, companyValues } from '../ops/documents';
import { signingContext, signingRecordHtml } from '../ops/signedAgreement';
import { esc, textToHtml, page, workerDocFooter, clientDocFooter, notCurrentBanner } from './ops/print';
import { dateKey } from '../ops/time';
import { openFor, addFile, submit as submitRequest, type RequestWithFiles } from '../ops/documentRequests';
import { sendDocumentsReceivedAlert } from '../services/email/documentRequests';

const noStore = (res: Response) => {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
};

const londonTime = (d: Date) => d.toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

async function linkOr404(req: Request, res: Response): Promise<DocumentLink | null> {
  const link = await resolveLink(String(req.params.token ?? ''));
  if (!link) {
    noStore(res);
    res.status(404);
    return null;
  }
  return link;
}

const linkActor = (link: DocumentLink) => (link.kind === 'WORKER_PACK' ? 'worker (secure link)' : 'client (secure link)');

function evidence(req: Request, link: DocumentLink, method: string): AcceptanceEvidence {
  const sessionUser = req.session?.isUser && req.session.userId ? req.session.userId : null;
  return {
    channel: 'link', method, linkId: link.id,
    authUserId: sessionUser && sessionUser === link.userId ? sessionUser : null,
    ip: req.ip ?? null, userAgent: String(req.headers['user-agent'] ?? '') || null,
  };
}

// ── What a link shows ─────────────────────────────────────────────────────

export async function workerPackState(userId: string) {
  const [user, docs] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } }),
    prisma.workerDocument.findMany({
      where: { userId, type: { in: ['KEY_INFORMATION_DOCUMENT', 'ZERO_HOURS_AGREEMENT', 'ASSIGNMENT_CONFIRMATION'] } },
      orderBy: { issuedAt: 'desc' },
      include: { booking: { select: { eventDate: true, shiftStart: true, role: true, venue: true } }, template: { select: { title: true } } },
    }),
  ]);
  const kid = docs.find((d) => d.type === 'KEY_INFORMATION_DOCUMENT' && d.status === 'ISSUED') ?? null;
  const agreed = docs.find((d) => d.type === 'ZERO_HOURS_AGREEMENT' && d.status === 'ACCEPTED') ?? null;
  const pending = docs.find((d) => d.type === 'ZERO_HOURS_AGREEMENT' && d.status === 'ISSUED' && (!agreed || d.version > agreed.version)) ?? null;
  const confirmations = docs.filter((d) => d.type === 'ASSIGNMENT_CONFIRMATION' && (d.status === 'ISSUED' || d.status === 'ACCEPTED')).slice(0, 20);
  return { user, kid, agreed, pending, confirmations, history: docs.filter((d) => d.status === 'SUPERSEDED' && d.type !== 'ASSIGNMENT_CONFIRMATION') };
}

export async function clientTermsState(clientId: string) {
  const [client, docs] = await Promise.all([
    prisma.client.findUnique({ where: { id: clientId }, select: { companyName: true, tradingName: true, contactName: true, clientType: true } }),
    prisma.clientDocument.findMany({ where: { clientId }, orderBy: { issuedAt: 'desc' } }),
  ]);
  const accepted = docs.find((d) => d.status === 'ACCEPTED') ?? null;
  const pending = docs.find((d) => d.status === 'ISSUED' && (!accepted || d.version > accepted.version)) ?? null;
  return { client, accepted, pending, consumer: client?.clientType === 'PRIVATE_CONSUMER' };
}

// ── Pages ─────────────────────────────────────────────────────────────────

const STYLE = `
  :root { --bg:#1C1F22; --surface:#25292D; --ink:#F3F1EC; --muted:#B9B6AE; --line:#3A3F44; --accent:#6FC29B; --accent-ink:#0F1D17; --warn:#E8C26B; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.55 'DM Sans', system-ui, -apple-system, Segoe UI, sans-serif; }
  .wrap { max-width:760px; margin:0 auto; padding:24px 16px 64px; }
  .brand { font-weight:700; letter-spacing:.14em; font-size:14px; color:var(--accent); }
  h1 { font-size:26px; line-height:1.2; margin:8px 0 6px; }
  .lede { color:var(--muted); margin:0 0 20px; }
  .steps { display:flex; gap:8px; flex-wrap:wrap; margin:0 0 20px; padding:0; list-style:none; font-size:14px; }
  .steps li { padding:6px 12px; border:1px solid var(--line); border-radius:999px; color:var(--muted); }
  .steps li.done { border-color:var(--accent); color:var(--accent); }
  .steps li.now { border-color:var(--ink); color:var(--ink); }
  .card { background:var(--surface); border:1px solid var(--line); border-radius:14px; padding:18px; margin:0 0 18px; }
  .card h2 { margin:0 0 4px; font-size:19px; }
  .meta { color:var(--muted); font-size:14px; margin:0 0 12px; }
  .doc { background:#fff; color:#111; border-radius:10px; padding:16px 18px; max-height:55vh; overflow:auto; font:15px/1.55 Georgia, 'Times New Roman', serif; }
  .doc h1 { font-size:20px; margin:0 0 10px; } .doc h2 { font-size:16px; margin:18px 0 6px; } .doc p { margin:0 0 10px; } .doc ul { margin:0 0 10px 18px; padding:0; }
  .row { display:flex; gap:10px; flex-wrap:wrap; align-items:center; margin:12px 0 0; }
  a { color:var(--accent); }
  .btn { display:inline-block; border:0; border-radius:10px; padding:12px 18px; font-family:inherit; font-size:16px; font-weight:600; line-height:1.2; cursor:pointer; text-decoration:none; }
  .btn-primary { background:var(--accent); color:var(--accent-ink); }
  .btn-ghost { background:transparent; color:var(--ink); border:1px solid var(--line); }
  .btn[disabled] { opacity:.5; cursor:not-allowed; }
  label.check { display:flex; gap:10px; align-items:flex-start; margin:14px 0 0; cursor:pointer; }
  label.check input { width:22px; height:22px; margin-top:2px; flex:none; accent-color:var(--accent); }
  .field { margin:12px 0 0; } .field label { display:block; font-size:14px; color:var(--muted); margin:0 0 4px; }
  .field input { width:100%; padding:12px; border-radius:10px; border:1px solid var(--line); background:var(--bg); color:var(--ink); font:inherit; }
  .ok { color:var(--accent); font-weight:600; } .warn { color:var(--warn); }
  .msg { margin:10px 0 0; min-height:1.2em; color:var(--warn); }
  .locked { color:var(--muted); font-style:italic; }
  ul.list { padding-left:18px; margin:6px 0 0; }
  footer { color:var(--muted); font-size:13px; margin-top:28px; }
  h2.section { font-size:14px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); margin:26px 0 10px; }
  .tag { display:inline-block; font-size:13px; font-weight:600; padding:2px 10px; border-radius:999px; border:1px solid var(--accent); color:var(--accent); vertical-align:middle; margin-left:6px; }
  .field input[type=file] { padding:10px; }
  .field textarea { width:100%; padding:12px; border-radius:10px; border:1px solid var(--line); background:var(--bg); color:var(--ink); font:inherit; min-height:70px; }
  .two { display:grid; grid-template-columns:1fr 1fr; gap:10px; } @media (max-width:520px) { .two { grid-template-columns:1fr; } }
  .or { color:var(--muted); font-size:14px; margin:14px 0 0; }
  .help { color:var(--muted); font-size:14px; margin:6px 0 0; }
  .optional { border:1px dashed var(--line); border-radius:10px; padding:4px 12px 12px; margin:16px 0 0; }
  .optional .tag { border-color:var(--muted); color:var(--muted); margin-left:0; }
  .doc .signing-record table { border-collapse:collapse; width:100%; font:13px/1.4 system-ui, sans-serif; }
  .doc .signing-record th, .doc .signing-record td { text-align:left; border-bottom:1px solid #ddd; padding:5px 4px; vertical-align:top; word-break:break-word; }
  .doc .signing-record .note { font:12px system-ui, sans-serif; color:#555; }
`;

function shell(title: string, body: string) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><meta name="theme-color" content="#1C1F22">
<title>${esc(title)}</title><style>${STYLE}</style></head>
<body><div class="wrap"><div class="brand">VERGO</div>${body}
<footer>${esc(companyValues()['company.legalName'])} trading as ${esc(companyValues()['company.tradingName'])}, company number ${esc(companyValues()['company.number'])}. Questions: <a href="mailto:${esc(companyValues()['company.email'])}">${esc(companyValues()['company.email'])}</a> or ${esc(companyValues()['company.phone'])}. This link is personal to you; please do not share it.</footer>
</div><script src="/js/document-links.js?v=3"></script></body></html>`;
}

const expiredPage = () => shell('Link not valid', '<h1>This link is not valid</h1><p class="lede">It may have expired or been replaced. Please contact VERGO and we will send you a new one.</p>');

function docCard(token: string, doc: { id: string; renderedBody: string }, label: string) {
  return `<div class="doc" tabindex="0" aria-label="${esc(label)}">${textToHtml(doc.renderedBody)}<div class="doc-end" aria-hidden="true"></div></div>
<div class="row"><a class="btn btn-ghost" href="/d/${esc(token)}/doc/${esc(doc.id)}" target="_blank" rel="noopener">Open full page / print / save as PDF</a></div>`;
}

const longDay = (d: Date) => d.toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' });

/** One thing we asked for: what they have sent so far, and the form to send it. */
function requestCard(token: string, q: RequestWithFiles) {
  const rtw = q.kind === 'RIGHT_TO_WORK';
  const sent = q.status === 'SUBMITTED';
  const id = esc(q.id);
  const files = q.files.length ? `<ul class="list">${q.files.map((f) => `<li class="ok">✓ ${esc(f.fileName)}</li>`).join('')}</ul>` : '';
  const rtwHelp = rtw
    ? `<p class="help"><strong>British or Irish passport:</strong> send a clear photo of the photo page. We will also need to see the original before your first shift (an expired passport is fine).</p>
<p class="help"><strong>Any other status</strong> (settled or pre-settled, a visa, a BRP): get a share code at <a href="https://www.gov.uk/prove-right-to-work" target="_blank" rel="noopener">gov.uk/prove-right-to-work</a> and enter it below with your date of birth.</p>`
    : '';
  const shareCode = rtw
    ? `<p class="or">Or, with a share code:</p>
<div class="two"><div class="field"><label for="sc-${id}">Share code</label><input id="sc-${id}" name="shareCode" autocomplete="off" maxlength="20" placeholder="W12 345 67X"></div>
<div class="field"><label for="dob-${id}">Date of birth</label><input id="dob-${id}" name="dateOfBirth" type="date" autocomplete="bday"></div></div>`
    : '';
  return `<div class="card" id="req-${id}"><h2>${esc(q.label)}${sent ? '<span class="tag">Sent, thank you</span>' : ''}</h2>
<p class="meta">Asked ${esc(longDay(q.createdAt))}${sent && q.submittedAt ? `. You sent this on ${esc(longDay(q.submittedAt))}; we will check it and let you know if we need anything else` : ''}.</p>
${rtwHelp}${files}
<form data-request="/api/v1/document-links/${esc(token)}/requests/${id}" data-kind="${rtw ? 'rtw' : 'other'}" novalidate>
<div class="field"><label for="f-${id}">${sent ? 'Add another photo or PDF' : 'Photo or PDF'}</label><input id="f-${id}" name="files" type="file" accept="image/*,application/pdf" multiple></div>
${shareCode}
<div class="field"><label for="n-${id}">Anything to add? (optional)</label><textarea id="n-${id}" name="note" maxlength="500"></textarea></div>
<div class="row"><button class="btn btn-primary" type="submit">${sent ? 'Send more' : 'Send'}</button></div><p class="msg" role="status"></p></form></div>`;
}

function workerPage(token: string, s: Awaited<ReturnType<typeof workerPackState>>, requests: RequestWithFiles[] = []) {
  const name = s.user ? s.user.firstName : '';
  const kidDone = Boolean(s.kid?.acknowledgedAt);
  const agreementDone = Boolean(s.agreed) && !s.pending;
  const step = (label: string, done: boolean, now: boolean) => `<li class="${done ? 'done' : now ? 'now' : ''}">${done ? '✓ ' : ''}${esc(label)}</li>`;

  let kidCard: string;
  if (!s.kid) {
    kidCard = '<div class="card"><h2>1. Key Information Document</h2><p class="locked">VERGO has not issued your Key Information Document yet.</p></div>';
  } else {
    kidCard = `<div class="card"><h2>1. Key Information Document</h2><p class="meta">Version ${s.kid.version}, issued ${esc(londonTime(s.kid.issuedAt))}</p>
${docCard(token, s.kid, 'Key Information Document')}
${kidDone
    ? `<p class="ok">✓ You confirmed you received this on ${esc(londonTime(s.kid.acknowledgedAt!))}.</p>`
    : `<form data-action="/api/v1/document-links/${esc(token)}/kid/${esc(s.kid.id)}/acknowledge">
<label class="check"><input type="checkbox" name="acknowledged" required> <span>${esc(KID_ACKNOWLEDGEMENT)}</span></label>
<div class="row"><button class="btn btn-primary" type="submit">Confirm I have received it</button></div><p class="msg" role="status"></p></form>`}
</div>`;
  }

  let agreementCard: string;
  const toAgree = s.pending;
  const agreementTitle = (toAgree ?? s.agreed)?.template.title.replace(/^VERGO /, '') ?? 'Worker agreement';
  const fullName = s.user ? `${s.user.firstName} ${s.user.lastName}`.trim() : '';
  if (toAgree) {
    agreementCard = `<div class="card"><h2>2. ${esc(agreementTitle)}</h2><p class="meta">Version ${toAgree.version}, issued ${esc(londonTime(toAgree.issuedAt))}${s.agreed ? `. You signed version ${s.agreed.version} on ${esc(londonTime(s.agreed.acceptedAt!))}; this newer version replaces it once you sign it.` : ''}</p>
${kidDone ? `${docCard(token, toAgree, agreementTitle)}
<form data-action="/api/v1/document-links/${esc(token)}/agreement/${esc(toAgree.id)}/accept" data-sign>
<p class="help" data-scroll-hint>Scroll to the end of the agreement to sign it.</p>
<div class="field"><label for="address">Your home address, with postcode</label><textarea id="address" name="address" autocomplete="street-address" required minlength="8" maxlength="300" rows="3"></textarea></div>
<label class="check"><input type="checkbox" name="agree" required> <span>${esc(AGREEMENT_STATEMENT)}</span></label>
<div class="field"><label for="typedName">Type your full name to sign (${esc(fullName)})</label><input id="typedName" name="typedName" autocomplete="name" required minlength="2" maxlength="200"></div>
<div class="optional"><label class="check"><input type="checkbox" name="optOut"> <span><span class="tag">Optional</span><br>${esc(OPT_OUT_STATEMENT.replace(/^Optional: /, ''))} You can sign without ticking this.</span></label></div>
<div class="row"><button class="btn btn-primary" type="submit" disabled>Sign the agreement</button></div>
<p class="meta">This is an electronic signature. Typing your name and pressing Sign records your agreement to this exact version, with the date, time, your IP address and browser. We email you a copy.</p>
<p class="msg" role="status"></p></form>`
    : '<p class="locked">Please read and confirm your Key Information Document first. The agreement opens once you have.</p>'}
</div>`;
  } else if (s.agreed) {
    agreementCard = `<div class="card"><h2>2. ${esc(agreementTitle)}</h2><p class="ok">✓ You signed version ${s.agreed.version} on ${esc(londonTime(s.agreed.acceptedAt!))} as “${esc(s.agreed.acceptedName ?? '')}”${s.agreed.workingTimeOptOut ? ', and opted out of the 48-hour average week' : ''}.</p>
<div class="row"><a class="btn btn-ghost" href="/d/${esc(token)}/doc/${esc(s.agreed.id)}" target="_blank" rel="noopener">View / print / save your signed agreement</a></div></div>`;
  } else {
    agreementCard = '<div class="card"><h2>2. Worker agreement</h2><p class="locked">VERGO has not issued your agreement yet.</p></div>';
  }

  const confirmations = s.confirmations.length
    ? `<div class="card"><h2>Assignment confirmations</h2><ul class="list">${s.confirmations.map((c) => `<li><a href="/d/${esc(token)}/doc/${esc(c.id)}" target="_blank" rel="noopener">${esc(c.booking ? `${dateKey(c.booking.eventDate)} ${c.booking.shiftStart} ${c.booking.role ?? ''} ${c.booking.venue ?? ''}` : `Issued ${londonTime(c.issuedAt)}`)}</a></li>`).join('')}</ul></div>`
    : '';

  const packHtml = `<ol class="steps">${step('Key Information Document', kidDone, !kidDone)}${step('Worker agreement', agreementDone, kidDone && !agreementDone)}</ol>
${kidCard}${agreementCard}${confirmations}`;
  if (!requests.length) {
    return shell('Your VERGO documents', `<h1>Your VERGO documents</h1>
<p class="lede">Hi ${esc(name)}. Please read your Key Information Document, confirm you have received it, then read and sign your worker agreement.</p>
${packHtml}`);
  }
  // Asked for documents: those first, then the contract when there is one.
  const hasPack = Boolean(s.kid || s.pending || s.agreed);
  const packOutstanding = Boolean((s.kid && !kidDone) || s.pending);
  const waiting = requests.some((q) => q.status === 'REQUESTED');
  const lede = waiting
    ? `Please send us what is below${packOutstanding ? ', then read and sign your agreement' : ''}. A photo from your phone is fine.`
    : `Thank you, we have what you sent and will check it.${packOutstanding ? ' Please now read and sign your agreement below.' : ''}`;
  return shell('Your VERGO documents', `<h1>Your documents</h1>
<p class="lede">Hi ${esc(name)}. ${lede}</p>
<h2 class="section">Documents we need</h2>
${requests.map((q) => requestCard(token, q)).join('')}
${hasPack ? `<h2 class="section">Your agreement</h2>${packHtml}` : ''}`);
}

function clientPage(token: string, s: Awaited<ReturnType<typeof clientTermsState>>) {
  if (s.consumer) {
    return shell('VERGO booking terms', '<h1>Consumer booking terms required</h1><p class="lede">Our business Terms of Business do not apply to private bookings. Please contact VERGO and we will send you the right terms for your booking.</p>');
  }
  const company = s.client ? s.client.companyName : '';
  let body = `<h1>Terms of Business</h1><p class="lede">VERGO Staffing Terms of Business for Temporary Staff Supply, for ${esc(company)}.</p>`;
  if (s.pending) {
    body += `<div class="card"><h2>Version ${s.pending.version}</h2><p class="meta">Issued ${esc(londonTime(s.pending.issuedAt))}${s.accepted ? `. Version ${s.accepted.version} was accepted on ${esc(londonTime(s.accepted.acceptedAt!))}; this version replaces it once accepted.` : ''}</p>
${docCard(token, s.pending, 'Terms of Business')}
<form data-action="/api/v1/document-links/${esc(token)}/terms/${esc(s.pending.id)}/accept">
<div class="field"><label for="legalBusinessName">Legal business name</label><input id="legalBusinessName" name="legalBusinessName" required minlength="2" maxlength="200" value="${esc(company)}"></div>
<div class="field"><label for="acceptedByName">Your name</label><input id="acceptedByName" name="acceptedByName" autocomplete="name" required minlength="2" maxlength="200"></div>
<div class="field"><label for="jobTitle">Your job title (optional)</label><input id="jobTitle" name="jobTitle" autocomplete="organization-title" maxlength="120"></div>
<label class="check"><input type="checkbox" name="authorised" required> <span>${esc(CLIENT_TERMS_STATEMENT)}</span></label>
<div class="field"><label for="typedName">Type your full name to accept</label><input id="typedName" name="typedName" required minlength="2" maxlength="200"></div>
<div class="row"><button class="btn btn-primary" type="submit">Accept the Terms of Business</button></div>
<p class="meta">This is an electronic acceptance of this exact version, recorded with the date and time.</p>
<p class="msg" role="status"></p></form></div>`;
  } else if (s.accepted) {
    body += `<div class="card"><p class="ok">✓ Version ${s.accepted.version} accepted for ${esc(s.accepted.legalBusinessName ?? '')} by ${esc(s.accepted.acceptedByName ?? '')} on ${esc(londonTime(s.accepted.acceptedAt!))}.</p>
<div class="row"><a class="btn btn-ghost" href="/d/${esc(token)}/doc/${esc(s.accepted.id)}" target="_blank" rel="noopener">View / print / save the Terms</a></div></div>`;
  } else {
    body += '<div class="card"><p class="locked">There are no Terms waiting for you. Please contact VERGO.</p></div>';
  }
  return shell('VERGO Terms of Business', body);
}

export const pages = Router();

pages.get('/:token', async (req, res, next) => {
  try {
    const link = await linkOr404(req, res);
    if (!link) return res.send(expiredPage());
    noStore(res);
    await prisma.documentLink.update({ where: { id: link.id }, data: { lastOpenedAt: new Date() } });
    if (link.kind === 'WORKER_PACK' && link.userId) {
      const [state, requests] = await Promise.all([workerPackState(link.userId), openFor(link.userId)]);
      return res.send(workerPage(req.params.token, state, requests));
    }
    if (link.kind === 'CLIENT_TERMS' && link.clientId) return res.send(clientPage(req.params.token, await clientTermsState(link.clientId)));
    res.status(404).send(expiredPage());
  } catch (error) { next(error); }
});

pages.get('/:token/doc/:docId', async (req, res, next) => {
  try {
    const link = await linkOr404(req, res);
    if (!link) return res.send(expiredPage());
    noStore(res);
    if (link.kind === 'WORKER_PACK' && link.userId) {
      const doc = await prisma.workerDocument.findFirst({ where: { id: req.params.docId, userId: link.userId, type: { in: ['KEY_INFORMATION_DOCUMENT', 'ZERO_HOURS_AGREEMENT', 'ASSIGNMENT_CONFIRMATION'] } } });
      if (!doc) return res.status(404).send(shell('Not found', '<h1>Document not found</h1>'));
      const record = doc.type === 'ZERO_HOURS_AGREEMENT' ? signingRecordHtml(doc, await signingContext(doc)) : '';
      return res.send(page(doc.type === 'KEY_INFORMATION_DOCUMENT' ? 'Key Information Document' : doc.type === 'ZERO_HOURS_AGREEMENT' ? 'Worker agreement' : 'Assignment Confirmation',
        workerDocFooter(doc, { internal: false }), textToHtml(doc.renderedBody) + record, notCurrentBanner(doc.status), 'VERGO'));
    }
    if (link.kind === 'CLIENT_TERMS' && link.clientId) {
      const doc = await prisma.clientDocument.findFirst({ where: { id: req.params.docId, clientId: link.clientId } });
      if (!doc) return res.status(404).send(shell('Not found', '<h1>Document not found</h1>'));
      return res.send(page('Terms of Business', clientDocFooter(doc, { internal: false }), textToHtml(doc.renderedBody), notCurrentBanner(doc.status), 'VERGO'));
    }
    res.status(404).send(expiredPage());
  } catch (error) { next(error); }
});

// ── API ───────────────────────────────────────────────────────────────────

export const api = Router();

api.use(rateLimit({ windowMs: 10 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false }));

function handle(fn: (req: Request, res: Response, link: DocumentLink) => Promise<unknown>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      noStore(res);
      const link = await resolveLink(String(req.params.token ?? ''));
      if (!link) return res.status(404).json({ ok: false, error: 'This link is not valid. It may have expired or been replaced.' });
      await fn(req, res, link);
    } catch (error: any) {
      if (error instanceof z.ZodError) return res.status(400).json({ ok: false, error: error.issues[0]?.message ?? 'Check the form and try again.' });
      if (error?.statusCode) return res.status(error.statusCode).json({ ok: false, error: error.message });
      next(error);
    }
  };
}

const summarise = <T extends { id: string; version: number; status: string; issuedAt: Date; acceptedAt: Date | null }>(d: T | null) =>
  d && { id: d.id, version: d.version, status: d.status, issuedAt: d.issuedAt, acceptedAt: d.acceptedAt };

api.get('/:token', handle(async (_req, res, link) => {
  if (link.kind === 'WORKER_PACK' && link.userId) {
    const s = await workerPackState(link.userId);
    return res.json({
      ok: true, data: {
        kind: 'worker',
        kid: s.kid && { ...summarise(s.kid), acknowledgedAt: s.kid.acknowledgedAt },
        agreed: summarise(s.agreed), pending: summarise(s.pending),
        confirmations: s.confirmations.map((c) => summarise(c)),
        requests: (await openFor(link.userId)).map((q) => ({
          id: q.id, kind: q.kind, label: q.label, status: q.status, askedAt: q.createdAt, submittedAt: q.submittedAt,
          files: q.files.map((f) => ({ id: f.id, fileName: f.fileName })),
        })),
      },
    });
  }
  const s = await clientTermsState(link.clientId!);
  if (s.consumer) return res.json({ ok: true, data: { kind: 'client', consumerTermsRequired: true, accepted: null, pending: null } });
  res.json({ ok: true, data: { kind: 'client', consumerTermsRequired: false, accepted: summarise(s.accepted), pending: summarise(s.pending) } });
}));

api.post('/:token/kid/:docId/acknowledge', handle(async (req, res, link) => {
  if (link.kind !== 'WORKER_PACK' || !link.userId) return res.status(404).json({ ok: false, error: 'Document not found' });
  z.object({ acknowledged: z.literal(true, { error: 'Tick the box to confirm you have received it.' }) }).parse(req.body);
  await acknowledgeKid(link.userId, req.params.docId, evidence(req, link, 'Acknowledged via secure link'), linkActor(link));
  res.json({ ok: true });
}));

api.post('/:token/agreement/:docId/accept', handle(async (req, res, link) => {
  if (link.kind !== 'WORKER_PACK' || !link.userId) return res.status(404).json({ ok: false, error: 'Document not found' });
  const body = z.object({
    agree: z.literal(true, { error: 'Tick the box to confirm you have read and agree to the agreement.' }),
    typedName: z.string({ error: (issue) => (issue.input === undefined ? 'Type your full name.' : undefined) }).trim().min(2, 'Type your full name.').max(200),
    address: z.string().trim().max(300, 'That address is too long.').optional().nullable(),
    optOut: z.boolean().optional(),
  }).parse(req.body);
  await acceptAgreement(link.userId, req.params.docId, body.typedName, evidence(req, link, 'Electronic signature via secure link'), linkActor(link),
    { address: body.address, optOut: body.optOut === true });
  res.json({ ok: true });
}));

/** One file for something we asked for. The page sends each file on its own, then /submit. */
api.post('/:token/requests/:requestId/files', handle(async (req, res, link) => {
  if (link.kind !== 'WORKER_PACK' || !link.userId) return res.status(404).json({ ok: false, error: 'Request not found' });
  const body = z.object({
    fileName: z.string().trim().min(1).max(255),
    dataBase64: z.string().min(1, 'That file was empty. Try choosing it again.').max(15_000_000, 'That file is over 10MB. Try a photo instead, or a smaller PDF.'),
  }).parse(req.body);
  const file = await addFile(link.userId, req.params.requestId, body, linkActor(link));
  res.status(201).json({ ok: true, data: file });
}));

/** They have sent everything for an item: tells the office. */
api.post('/:token/requests/:requestId/submit', handle(async (req, res, link) => {
  if (link.kind !== 'WORKER_PACK' || !link.userId) return res.status(404).json({ ok: false, error: 'Request not found' });
  const body = z.object({
    note: z.string().trim().max(500).optional().nullable(),
    shareCode: z.string().trim().max(20).optional().nullable(),
    dateOfBirth: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Give your date of birth as a date.')]).optional().nullable(),
  }).parse(req.body ?? {});
  const row = await submitRequest(link.userId, req.params.requestId, {
    note: body.note || null, shareCode: body.shareCode || null, dateOfBirth: body.dateOfBirth || null,
  }, linkActor(link));
  const user = await prisma.user.findUnique({ where: { id: link.userId }, select: { firstName: true, lastName: true } });
  const alert = await sendDocumentsReceivedAlert({
    workerName: [user?.firstName, user?.lastName].filter(Boolean).join(' ') || 'A worker',
    userId: link.userId,
    items: [{
      label: row.kind === 'RIGHT_TO_WORK' ? 'Right to work' : row.label,
      files: row.files.length,
      note: body.shareCode ? 'share code given' : body.note || null,
    }],
  }).catch(() => null);
  if (!alert?.success) console.warn('[DOCUMENT REQUESTS] office alert not sent for', row.id);
  res.json({ ok: true, data: { status: row.status } });
}));

api.post('/:token/terms/:docId/accept', handle(async (req, res, link) => {
  if (link.kind !== 'CLIENT_TERMS' || !link.clientId) return res.status(404).json({ ok: false, error: 'Document not found' });
  const body = z.object({
    authorised: z.literal(true, { error: 'Tick the box to confirm you are authorised and agree.' }),
    legalBusinessName: z.string().trim().min(2, 'Give the legal business name.').max(200),
    acceptedByName: z.string().trim().min(2, 'Give your name.').max(200),
    jobTitle: z.string().trim().max(120).optional().nullable(),
    typedName: z.string().trim().min(2, 'Type your full name to accept.').max(200),
  }).parse(req.body);
  await acceptClientTerms(link.clientId, req.params.docId, body, evidence(req, link, 'Electronic acceptance via secure link'), linkActor(link));
  res.json({ ok: true });
}));
