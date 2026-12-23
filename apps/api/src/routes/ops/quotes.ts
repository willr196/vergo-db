/**
 * Quote versions on an Ops booking (ops/quotes.ts, docs/run-o-quotes.md).
 * Admin only, like the rest of /api/v1/ops. The client's copy is
 * /ops/print/quote/:id, built from the frozen client view alone.
 */
import { Router } from 'express';
import { z } from 'zod';
import { actorOf } from '../../ops/audit';
import { ACCEPTANCE_METHODS, acceptQuote, clientViewOf, issueQuote, quotesFor, withdrawQuote } from '../../ops/quotes';
import { handle, fail, ymd, optionalText } from './common';

const r = Router();

r.get('/bookings/:id/quotes', handle(async (req, res) => {
  res.json({ ok: true, data: await quotesFor(req.params.id) });
}));

r.post('/bookings/:id/quotes', handle(async (req, res) => {
  const body = z.object({
    issuedTo: z.string().trim().min(2).max(200),
    expiresOn: ymd,
    changeReason: optionalText(500),
  }).parse(req.body);
  const quote = await issueQuote(actorOf(req), req.params.id, body);
  res.status(201).json({ ok: true, data: { id: quote.id, version: quote.version, ...(await quotesFor(req.params.id)) } });
}));

r.post('/quotes/:id/accept', handle(async (req, res) => {
  const body = z.object({
    acceptedByName: z.string().trim().min(2).max(120),
    method: z.enum(ACCEPTANCE_METHODS),
    evidence: z.string().trim().min(3).max(500),
    confirmed: z.literal(true, { message: 'confirm the client approved this version' }),
  }).parse(req.body);
  const { quote, repeated } = await acceptQuote(actorOf(req), req.params.id, body);
  res.json({ ok: true, repeated, data: await quotesFor(quote.opsBookingId) });
}));

r.post('/quotes/:id/withdraw', handle(async (req, res) => {
  const body = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
  const quote = await withdrawQuote(actorOf(req), req.params.id, body.reason);
  res.json({ ok: true, data: await quotesFor(quote.opsBookingId) });
}));

/** The client's copy of one version, as data: no pay, cost or internal notes. */
r.get('/quotes/:id/client', handle(async (req, res) => {
  const found = await clientViewOf(req.params.id);
  if (!found) fail(404, 'Quote not found');
  res.json({ ok: true, data: found });
}));

export default r;
