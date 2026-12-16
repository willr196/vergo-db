/**
 * Google Sheets client, as one Google Cloud service account.
 *
 * GOOGLE_SERVICE_ACCOUNT_JSON holds the account's JSON key (raw, or base64 so
 * it fits a Fly secret on one line). A sheet is readable once it is shared
 * with the account's client_email, as Viewer, like sharing with a person; no
 * sheet needs to be public. Writing needs the sheet shared as Editor, and the
 * admin writes to one place only: the tab it owns for its own shifts
 * (ops/sheetExport.ts). Linked tabs are only ever read.
 *
 * No Google SDK: the token is a signed JWT swapped for an access token (kept
 * until a minute before it expires), then two plain REST calls.
 */

import jwt from 'jsonwebtoken';
import { reportConfigProblem } from '../configHealth';

// The account can only touch sheets shared with it; Viewer shares stay read only.
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const API = 'https://sheets.googleapis.com/v4/spreadsheets';
const SETTING = 'GOOGLE_SERVICE_ACCOUNT_JSON';

interface ServiceAccount { client_email: string; private_key: string; token_uri: string }

type Fetch = typeof globalThis.fetch;
let fetchImpl: Fetch = (...args) => globalThis.fetch(...args);
let token: { value: string; until: number } | null = null;
let account: ServiceAccount | null | undefined;

/** Tests swap in a fake fetch and key; pass nothing to go back to the real ones. */
export function setSheetsTestDoubles(doubles: { fetch?: Fetch; account?: ServiceAccount | null } = {}) {
  fetchImpl = doubles.fetch ?? ((...args) => globalThis.fetch(...args));
  account = doubles.account === undefined ? undefined : doubles.account;
  token = null;
}

function readAccount(): ServiceAccount | null {
  if (account !== undefined) return account;
  const raw = process.env[SETTING]?.trim();
  if (!raw) { account = null; return null; }
  try {
    const text = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(text);
    if (typeof parsed.client_email !== 'string' || typeof parsed.private_key !== 'string') throw new Error('no client_email or private_key');
    account = {
      client_email: parsed.client_email,
      // A key pasted through a shell or a .env sometimes arrives with literal \n.
      private_key: parsed.private_key.replace(/\\n/g, '\n'),
      token_uri: typeof parsed.token_uri === 'string' ? parsed.token_uri : 'https://oauth2.googleapis.com/token',
    };
    reportConfigProblem(SETTING, null);
  } catch (error: any) {
    account = null;
    reportConfigProblem(SETTING, `Not a service account JSON key (${error?.message ?? 'unreadable'}). Google Sheets are off.`);
  }
  return account;
}

/** The address to share sheets with, or null when no key is set. */
export function sheetsServiceEmail(): string | null {
  return readAccount()?.client_email ?? null;
}

export function sheetsConfigured(): boolean {
  return readAccount() !== null;
}

export class SheetsError extends Error {
  constructor(message: string, public statusCode = 502) { super(message); }
}

async function accessToken(): Promise<string> {
  const acct = readAccount();
  if (!acct) throw new SheetsError('Google Sheets is not set up: GOOGLE_SERVICE_ACCOUNT_JSON is missing or unreadable.', 503);
  if (token && token.until > Date.now()) return token.value;
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    { iss: acct.client_email, scope: SCOPE, aud: acct.token_uri, iat: now, exp: now + 3600 },
    acct.private_key,
    { algorithm: 'RS256' },
  );
  const res = await fetchImpl(acct.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new SheetsError(`Google refused the service account key (${body.error_description || body.error || res.status}).`, 503);
  }
  token = { value: body.access_token, until: Date.now() + (Number(body.expires_in) || 3600) * 1000 - 60_000 };
  return token.value;
}

async function call(url: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
  const write = init.method != null && init.method !== 'GET';
  const res = await fetchImpl(url, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${await accessToken()}`, ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const body: any = await res.json().catch(() => ({}));
  if (res.ok) return body;
  if (res.status === 403) {
    throw new SheetsError(write
      ? `The admin cannot write to this sheet. Share it with ${sheetsServiceEmail()} as Editor, then try again.`
      : `No access to this sheet. Share it with ${sheetsServiceEmail()} as Viewer, then try again.`, 403);
  }
  if (res.status === 404) throw new SheetsError('No Google Sheet at that link.', 404);
  if (res.status === 400) throw new SheetsError(`Google could not read that tab (${body?.error?.message ?? 'bad request'}).`, 400);
  throw new SheetsError(`Google Sheets answered ${res.status}${body?.error?.message ? `: ${body.error.message}` : ''}.`);
}

/** The spreadsheet id and, if the link has one, the tab's gid. Accepts a bare id. */
export function parseSheetLink(input: string): { spreadsheetId: string; gid: number | null } | null {
  const v = input.trim();
  const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/.exec(v);
  const id = m ? m[1] : /^[a-zA-Z0-9_-]{20,}$/.test(v) ? v : null;
  if (!id) return null;
  const g = /[#?&]gid=(\d+)/.exec(v);
  return { spreadsheetId: id, gid: g ? Number(g[1]) : null };
}

export interface SheetTab { gid: number; title: string }

export async function getSpreadsheet(spreadsheetId: string): Promise<{ title: string; tabs: SheetTab[] }> {
  const body = await call(`${API}/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties(sheetId,title,index)`);
  const tabs: SheetTab[] = (body.sheets ?? [])
    .map((s: any) => s.properties)
    .sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0))
    .map((p: any) => ({ gid: Number(p.sheetId ?? 0), title: String(p.title ?? '') }));
  return { title: String(body.properties?.title ?? ''), tabs };
}

/** Every filled cell of one tab, as the sheet shows it (dates and money formatted). */
export async function getTabValues(spreadsheetId: string, tabTitle: string): Promise<string[][]> {
  const range = `'${tabTitle.replace(/'/g, "''")}'`;
  const body = await call(`${API}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`);
  return (body.values ?? []).map((row: unknown[]) => row.map((c) => (c == null ? '' : String(c))));
}

const quoteTab = (title: string) => `'${title.replace(/'/g, "''")}'`;

/** Adds a tab with a bold, frozen header row; returns its gid. */
export async function addTab(spreadsheetId: string, title: string): Promise<number> {
  const gid = Math.floor(Math.random() * 1_000_000_000) + 1;
  await call(`${API}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
    method: 'POST',
    body: {
      requests: [
        { addSheet: { properties: { sheetId: gid, title, gridProperties: { frozenRowCount: 1 } } } },
        { repeatCell: { range: { sheetId: gid, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } },
      ],
    },
  });
  return gid;
}

/**
 * Replaces a tab's contents from A1 with these rows, as if typed (USER_ENTERED:
 * ISO dates become dates, numbers numbers), then clears anything below and to
 * the right left over from a longer write. Callers escape text that could read
 * as a formula.
 */
export async function replaceTabValues(spreadsheetId: string, title: string, values: Array<Array<string | number>>) {
  const id = encodeURIComponent(spreadsheetId);
  const width = Math.max(1, ...values.map((r) => r.length));
  await call(`${API}/${id}/values/${encodeURIComponent(`${quoteTab(title)}!A1`)}?valueInputOption=USER_ENTERED`, {
    method: 'PUT', body: { range: `${quoteTab(title)}!A1`, majorDimension: 'ROWS', values },
  });
  await call(`${API}/${id}/values:batchClear`, {
    method: 'POST',
    body: { ranges: [`${quoteTab(title)}!A${values.length + 1}:ZZ`, `${quoteTab(title)}!${colLetter(width)}1:ZZ${values.length}`] },
  });
}

/** A1 letter of the column after the given width (width 3 gives D). */
function colLetter(width: number): string {
  let s = '';
  for (let n = width + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
