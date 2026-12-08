// Reusable email template components
//
// Every VERGO email is built from these, so they carry the brand: the
// Greenroom palette and type of the public site (see public/vergo-theme.css).
// Email clients cannot read CSS variables, so the colours live once, here.
//
// Fonts: Instrument Serif for headings and the wordmark, Inter for text, from
// the site's own files. Apple Mail and iOS use them; Gmail and Outlook ignore
// web fonts and fall back to Georgia for headings and Segoe UI / Helvetica /
// Arial for text, which is why every stack ends in a system font of the same shape.

import type { InfoBoxVariant, FooterOptions } from '../types';
import { SITE } from '../../../site/content';

/** Public site origin: fonts and links must work from an inbox, never localhost. */
const SITE_URL = 'https://vergoltd.com';

export const COLORS = {
  green: '#0C3B2E',      // Greenroom ground
  greenDeep: '#06281F',
  emerald: '#35E89A',    // the one accent
  paper: '#F5F4EE',
  white: '#FFFFFF',
  ink: '#1B2420',        // body text
  muted: '#5E6A64',      // labels, small print
  line: '#E3E1D8',       // hairlines and card borders
  panel: '#F8F7F2',      // cards inside the white body
  // Notice boxes: muted, so a warning reads as a note rather than an alarm.
  warningBg: '#FBF4E4',
  warningBorder: '#C8902B',
  infoBg: '#EEF4F1',
  infoBorder: '#0C3B2E',
  successBg: '#E8F6EE',
  successBorder: '#1F7A4D',
  dangerBg: '#FBECEA',
  dangerBorder: '#B3261E',
} as const;

export const FONT_TEXT = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif";
export const FONT_DISPLAY = "'Instrument Serif', Georgia, 'Times New Roman', serif";
export const FONT_MONO = "'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace";

// HTML escaping for security
const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const safe = (value: string | number | null | undefined): string =>
  escapeHtml(String(value ?? ''));

const link = (href: string, text: string): string =>
  `<a href="${safe(href)}" style="color: ${COLORS.green}; text-decoration: underline;">${safe(text)}</a>`;

// Base email wrapper. Tables, not divs, so Outlook keeps the 600px column.
const emailWrapper = (content: string): string => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>VERGO</title>
  <style>
    @font-face { font-family: 'Instrument Serif'; font-style: normal; font-weight: 100 900; src: url('${SITE_URL}/fonts/instrument-serif-latin.woff2') format('woff2'); }
    @font-face { font-family: 'Inter'; font-style: normal; font-weight: 100 900; src: url('${SITE_URL}/fonts/inter-latin.woff2') format('woff2'); }
    @font-face { font-family: 'JetBrains Mono'; font-style: normal; font-weight: 400 500; src: url('${SITE_URL}/fonts/jetbrains-mono-500-latin.woff2') format('woff2'); }
    a { color: ${COLORS.green}; }
    p, li { margin-top: 0; }
    @media (max-width: 620px) {
      .vg-pad { padding-left: 22px !important; padding-right: 22px !important; }
    }
  </style>
</head>
<body style="margin: 0; padding: 0; background-color: ${COLORS.paper}; font-family: ${FONT_TEXT}; color: ${COLORS.ink}; -webkit-font-smoothing: antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: ${COLORS.paper};">
    <tr>
      <td align="center" style="padding: 28px 12px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width: 100%; max-width: 600px; border-collapse: separate;">
          ${content}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;

// Green band with the wordmark, then a thin emerald rule.
const emailHeader = (): string => `
<tr>
  <td class="vg-pad" style="background-color: ${COLORS.green}; padding: 26px 40px; border-radius: 12px 12px 0 0;">
    <a href="${SITE_URL}" style="text-decoration: none; color: ${COLORS.paper}; font-family: ${FONT_DISPLAY}; font-size: 26px; font-weight: 400; letter-spacing: 0.14em;">VERGO</a>
  </td>
</tr>
<tr>
  <td style="background-color: ${COLORS.emerald}; height: 3px; line-height: 3px; font-size: 0;">&nbsp;</td>
</tr>
`;

// Company details and, where the email allows it, an unsubscribe link.
const emailFooter = (options: FooterOptions = {}): string => {
  const { showUnsubscribe = false, unsubscribeUrl } = options;
  const contact = [
    link(SITE_URL, 'vergoltd.com'),
    SITE.publicEmail ? link(`mailto:${SITE.publicEmail}`, SITE.publicEmail) : '',
    SITE.phoneDisplay ? link(`tel:${SITE.phoneE164}`, SITE.phoneDisplay) : '',
  ].filter(Boolean).join(' &nbsp;&middot;&nbsp; ');

  return `
<tr>
  <td class="vg-pad" style="padding: 22px 40px 8px; font-family: ${FONT_TEXT}; font-size: 12px; line-height: 1.6; color: ${COLORS.muted};">
    <p style="margin: 0 0 6px;">${contact}</p>
    <p style="margin: 0;">${safe(SITE.legalName)}, registered in ${safe(SITE.jurisdiction)}, company no. ${safe(SITE.companyNumber)}. ${safe(SITE.registeredOffice)}.</p>
    ${showUnsubscribe && unsubscribeUrl ? `
    <p style="margin: 12px 0 0;"><a href="${safe(unsubscribeUrl)}" style="color: ${COLORS.muted}; text-decoration: underline;">Unsubscribe from these emails</a></p>
    ` : ''}
  </td>
</tr>
`;
};

// Primary call to action: a solid green button, left-aligned with the text.
export const primaryButton = (text: string, href: string): string => `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 26px 0;">
  <tr>
    <td style="background-color: ${COLORS.green}; border-radius: 8px;">
      <a href="${safe(href)}" style="display: inline-block; padding: 14px 26px; font-family: ${FONT_TEXT}; font-size: 15px; font-weight: 600; color: ${COLORS.white}; text-decoration: none; border-radius: 8px;">${safe(text)}</a>
    </td>
  </tr>
</table>
`;

// Notice boxes: a tinted panel with a coloured left edge.
export const infoBox = (content: string, variant: InfoBoxVariant = 'info'): string => {
  const styles: Record<InfoBoxVariant, { bg: string; border: string }> = {
    warning: { bg: COLORS.warningBg, border: COLORS.warningBorder },
    info: { bg: COLORS.infoBg, border: COLORS.infoBorder },
    success: { bg: COLORS.successBg, border: COLORS.successBorder },
    danger: { bg: COLORS.dangerBg, border: COLORS.dangerBorder },
  };
  const style = styles[variant];

  return `
<div style="margin: 22px 0; padding: 16px 18px; background-color: ${style.bg}; border-left: 3px solid ${style.border}; border-radius: 4px; font-size: 14px; line-height: 1.6; color: ${COLORS.ink};">
  ${content}
</div>
`;
};

/** A small heading inside a card or notice. */
export const cardHeading = (text: string): string =>
  `<p style="margin: 0 0 10px; font-family: ${FONT_TEXT}; font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: ${COLORS.muted};">${safe(text)}</p>`;

// A bordered panel inside the white body.
export const contentCard = (content: string, title?: string): string => `
<div style="background-color: ${COLORS.panel}; border: 1px solid ${COLORS.line}; padding: 18px 20px; border-radius: 8px; margin: 0 0 18px;">
  ${title ? cardHeading(title) : ''}
  ${content}
</div>
`;

// The same panel with a green left edge, for the one thing the email is about.
export const accentCard = (content: string): string => `
<div style="background-color: ${COLORS.panel}; border: 1px solid ${COLORS.line}; border-left: 3px solid ${COLORS.green}; padding: 18px 20px; border-radius: 8px; margin: 20px 0;">
  ${content}
</div>
`;

// Styled list items
export const listItems = (items: string[]): string => {
  if (!items.length) return '';
  return `
<ul style="margin: 8px 0 14px; padding-left: 20px;">
  ${items.map(item => `<li style="margin-bottom: 6px;">${safe(item)}</li>`).join('')}
</ul>
`;
};

// Ordered list
export const orderedList = (items: string[]): string => {
  if (!items.length) return '';
  return `
<ol style="margin: 8px 0 14px; padding-left: 20px;">
  ${items.map(item => `<li style="margin-bottom: 6px;">${safe(item)}</li>`).join('')}
</ol>
`;
};

/**
 * Label and value rows as a two-column table. A row with no value is left out.
 * The optional third item is trusted HTML shown in place of the escaped value
 * (a mailto link, say).
 */
export type DetailRow = [string, string | number | null | undefined, string?];

export const detailTable = (rows: DetailRow[], options: { preWrapLabel?: string } = {}): string => {
  const shown = rows.filter(([, value, html]) => html !== undefined || (value !== undefined && value !== null && value !== ''));
  if (!shown.length) return '';
  const body = shown.map(([label, value, html], i) => {
    const border = i === shown.length - 1 ? '' : `border-bottom: 1px solid ${COLORS.line};`;
    const wrap = options.preWrapLabel === label ? ' white-space: pre-wrap;' : '';
    return `<tr>
      <td valign="top" style="padding: 9px 16px 9px 0; ${border} width: 34%; font-size: 13px; color: ${COLORS.muted};">${safe(label)}</td>
      <td valign="top" style="padding: 9px 0; ${border} font-size: 14px; color: ${COLORS.ink};${wrap}">${html ?? safe(value)}</td>
    </tr>`;
  }).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse: collapse; font-family: ${FONT_TEXT}; line-height: 1.5;">${body}</table>`;
};

// Detail row (label: value), for a single line outside a table.
export const detailRow = (label: string, value: string | number | null | undefined): string => {
  if (value === null || value === undefined || value === '') return '';
  return `<p style="margin: 0 0 8px;"><span style="color: ${COLORS.muted};">${safe(label)}:</span> ${safe(value)}</p>`;
};

// Email link
export const emailLink = (email: string): string => link(`mailto:${email}`, email);

// The white body of the email.
export const emailBody = (content: string): string => `
<div class="vg-pad" style="background-color: ${COLORS.white}; padding: 36px 40px 32px; border-radius: 0 0 12px 12px; font-family: ${FONT_TEXT}; font-size: 15px; line-height: 1.65; color: ${COLORS.ink};">
  ${content}
</div>
`;

// Section heading. The emoji argument is accepted for older callers and ignored.
export const sectionHeading = (text: string, _emoji?: string): string => `
<h1 style="margin: 0 0 20px; font-family: ${FONT_DISPLAY}; font-size: 30px; line-height: 1.15; font-weight: 400; letter-spacing: 0; color: ${COLORS.green};">${safe(text)}</h1>
`;

// Plain text paragraph (escaped).
export const paragraph = (text: string): string =>
  `<p style="margin: 0 0 14px;">${safe(text)}</p>`;

// Paragraph of trusted HTML: only for markup built here, with values passed through safe().
export const htmlParagraph = (html: string): string =>
  `<p style="margin: 0 0 14px;">${html}</p>`;

// Sign-off line.
export const signOff = (closing = 'Best regards,', name = 'The VERGO team'): string =>
  `<p style="margin: 24px 0 0;">${safe(closing)}<br>${safe(name)}</p>`;

// Small print, such as a reference number.
export const smallPrint = (html: string): string =>
  `<p style="margin: 18px 0 0; font-size: 12px; color: ${COLORS.muted};">${html}</p>`;

export const mono = (text: string | number | null | undefined): string =>
  `<span style="font-family: ${FONT_MONO}; font-size: 12px;">${safe(text)}</span>`;

// Link display (for copy-paste URLs)
export const linkDisplay = (url: string, label?: string): string => `
${label ? `<p style="margin: 0 0 6px; color: ${COLORS.muted}; font-size: 13px;">${safe(label)}</p>` : ''}
<p style="margin: 0 0 14px; color: ${COLORS.muted}; font-family: ${FONT_MONO}; font-size: 12px; word-break: break-all; background-color: ${COLORS.paper}; padding: 10px 12px; border-radius: 4px;">${safe(url)}</p>
`;

// Compose a full email from parts
export const composeEmail = (parts: {
  header?: boolean;
  body: string;
  footer?: FooterOptions;
}): string => {
  const { header = true, body, footer = {} } = parts;
  return emailWrapper(`
    ${header ? emailHeader() : ''}
    <tr><td>${header ? body : body.replace('border-radius: 0 0 12px 12px', 'border-radius: 12px')}</td></tr>
    ${emailFooter(footer)}
  `);
};
