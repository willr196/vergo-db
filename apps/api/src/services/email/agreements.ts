/**
 * The signed worker agreement, sent when it is signed (src/ops/signedAgreement.ts):
 * the worker's own copy, and the office's copy, each with the signed agreement
 * attached as a standalone HTML file. Never throws; check the result.
 */

import { env } from '../../env';
import { sendEmailSilent, TO_EMAIL } from './sender';
import { safe, composeEmail, emailBody, sectionHeading, paragraph, primaryButton, infoBox } from './templates/components';

const longDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
const at = (d: Date) => d.toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export async function sendSignedAgreementCopies(data: {
  workerEmail: string;
  workerName: string;
  userId: string;
  version: number;
  signedAt: Date;
  optOut: boolean;
  attachment: { filename: string; content: Buffer };
}): Promise<{ worker: boolean; office: boolean }> {
  const first = data.workerName.split(' ')[0] || 'there';
  const workerHtml = composeEmail({
    body: emailBody(`
      ${sectionHeading('Your signed VERGO agreement')}
      <p>Hi ${safe(first)},</p>
      ${paragraph(`Thank you for signing your VERGO Casual Worker Agreement (version ${data.version}) on ${at(data.signedAt)}. Your copy is attached: open it in any browser to read, print or save it as a PDF.`)}
      ${paragraph(data.optOut
        ? 'You also chose to opt out of the 48-hour average working week. You can withdraw that at any time by giving us 7 days\' written notice.'
        : 'You did not opt out of the 48-hour average working week.')}
      ${infoBox('<p style="margin: 0; font-size: 14px;">Please keep this email. If anything in the attached copy is wrong, reply to this email and let us know.</p>', 'info')}
      <p>Thanks,<br><strong>The VERGO Team</strong></p>
    `),
  });
  const profileUrl = `${env.webOrigin.replace(/\/+$/, '')}/admin-staff-profile?id=${encodeURIComponent(data.userId)}`;
  const officeHtml = composeEmail({
    body: emailBody(`
      ${sectionHeading(`${data.workerName} signed their agreement`)}
      ${paragraph(`Casual Worker Agreement version ${data.version}, signed ${at(data.signedAt)}. 48-hour opt-out: ${data.optOut ? 'yes' : 'no'}. The signed copy, with its signing record, is attached.`)}
      ${primaryButton('Open their profile', profileUrl)}
    `),
  });
  const [worker, office] = await Promise.all([
    data.workerEmail
      ? sendEmailSilent({
        to: data.workerEmail,
        subject: 'Your signed VERGO agreement',
        html: workerHtml,
        emailType: 'document-link',
        userId: data.userId,
        attachments: [data.attachment],
        tags: [{ name: 'category', value: 'agreement-signed' }, { name: 'source', value: 'ops' }],
      })
      : Promise.resolve(null),
    sendEmailSilent({
      to: TO_EMAIL,
      subject: `Agreement signed: ${data.workerName} (${longDate(data.signedAt)})`,
      html: officeHtml,
      attachments: [data.attachment],
      tags: [{ name: 'category', value: 'agreement-signed-alert' }, { name: 'source', value: 'ops' }],
    }),
  ]);
  return { worker: Boolean(worker?.success), office: Boolean(office?.success) };
}
