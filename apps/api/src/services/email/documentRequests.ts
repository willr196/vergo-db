/**
 * Emails for "Request documents" on the staff profile (src/ops/documentRequests.ts):
 * the one email to the worker listing everything asked for, with their secure
 * link, and the alert to the office when they send something back.
 * Neither throws; check `success`.
 */

import { env } from '../../env';
import { sendEmailSilent, TO_EMAIL } from './sender';
import type { EmailResult } from './types';
import { safe, composeEmail, emailBody, sectionHeading, paragraph, primaryButton, linkDisplay, infoBox, listItems } from './templates/components';

const longDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });

export async function sendDocumentRequestEmail(data: {
  to: string;
  name: string;
  userId: string;
  /** What they are asked for, as it reads to them. */
  items: string[];
  /** One of the items is right to work: explain the two ways to prove it. */
  rightToWork: boolean;
  url: string;
  expiresAt: Date;
  reminder?: boolean;
}): Promise<EmailResult> {
  const html = composeEmail({
    body: emailBody(`
      ${sectionHeading(data.reminder ? 'A reminder: documents we need from you' : 'Documents we need from you')}
      <p>Hi ${safe(data.name)},</p>
      ${paragraph(data.reminder
        ? 'We are still waiting for the following. We cannot book you onto shifts until we have them:'
        : 'Before we can book you onto shifts we need the following from you:')}
      ${listItems(data.items)}
      ${paragraph('Open your secure page to send them. You can take a photo with your phone or upload a PDF, and it only takes a couple of minutes.')}
      ${primaryButton('Send my documents', data.url)}
      ${linkDisplay(data.url, 'Or copy this link into your browser:')}
      ${data.rightToWork ? infoBox(`<p style="margin: 0 0 6px; font-size: 14px;"><strong>Proving your right to work</strong></p>
        <p style="margin: 0 0 6px; font-size: 14px;">British or Irish passport: upload a photo of the photo page. We will also need to see the original before your first shift (an expired passport is fine).</p>
        <p style="margin: 0; font-size: 14px;">Any other status (settled or pre-settled, a visa, a BRP): get a share code at gov.uk/prove-right-to-work and enter it with your date of birth. No appointment needed.</p>`, 'info') : ''}
      ${infoBox(`<p style="margin: 0; font-size: 14px;">This link is personal to you. Please do not forward it. It works until ${safe(longDate(data.expiresAt))}. Easier to reply? Just reply to this email with your documents attached.</p>`, 'warning')}
      <p>Thanks,<br><strong>The VERGO Team</strong></p>
    `),
  });
  const result = await sendEmailSilent({
    to: data.to,
    subject: data.reminder ? 'Reminder: documents VERGO needs from you' : 'VERGO: documents we need from you',
    html,
    emailType: 'document-link',
    userId: data.userId,
    tags: [{ name: 'category', value: 'document-request' }, { name: 'source', value: 'ops' }],
  });
  return result ?? { id: '', success: false, error: 'Email not sent' };
}

/** To the office: a worker sent something through their link. */
export async function sendDocumentsReceivedAlert(data: {
  workerName: string;
  userId: string;
  items: Array<{ label: string; files: number; note: string | null }>;
}): Promise<EmailResult> {
  const profileUrl = `${env.webOrigin.replace(/\/+$/, '')}/admin-staff-profile?id=${encodeURIComponent(data.userId)}`;
  const html = composeEmail({
    body: emailBody(`
      ${sectionHeading(`${safe(data.workerName)} sent documents`)}
      ${listItems(data.items.map((i) => `${i.label}: ${i.files ? `${i.files} file${i.files === 1 ? '' : 's'}` : 'no file'}${i.note ? ` (note: ${i.note})` : ''}`))}
      ${paragraph('Open their profile to look at them, then mark each one received. Right to work still needs the check recording in Ops.')}
      ${primaryButton('Open their profile', profileUrl)}
    `),
  });
  const result = await sendEmailSilent({
    to: TO_EMAIL,
    subject: `${data.workerName} sent documents`,
    html,
    tags: [{ name: 'category', value: 'document-request-alert' }, { name: 'source', value: 'ops' }],
  });
  return result ?? { id: '', success: false, error: 'Email not sent' };
}
