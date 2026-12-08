// Email template builders for each email type

import { env } from '../../../env';
import { SITE } from '../../../site/content';
import type { EmailTemplateData } from '../types';
import {
  safe,
  composeEmail,
  emailBody,
  sectionHeading,
  contentCard,
  accentCard,
  primaryButton,
  infoBox,
  listItems,
  orderedList,
  emailLink,
  linkDisplay,
  paragraph,
  htmlParagraph,
  detailTable,
  cardHeading,
  signOff,
  smallPrint,
  mono,
  COLORS,
} from './components';

/*
 * Worker- and client-facing emails do not link to a sign-in page. They used to
 * point at `${webOrigin}/portal-login` and `${webOrigin}/client-login`, neither
 * of which has ever existed, so every "Log In to VERGO" button landed on a 404.
 * There is no web portal, so these emails now say we will be in contact and ask
 * people to reply — which is how the work is actually arranged. Admin-facing
 * emails still link into the admin panel, which does exist.
 *
 * Tone: sentence-case headings, no emoji, no exclamation marks. Text with
 * markup goes through htmlParagraph (values inside it through safe());
 * paragraph() escapes everything, so markup passed to it shows as raw tags.
 */

const greeting = (name?: string | null): string => htmlParagraph(`Hi ${safe(name || 'there')},`);

/** The title and role line at the top of a shift card. */
const shiftTitle = (title?: string | null, role?: string | null): string => `
  <p style="margin: 0 0 2px; font-size: 17px; font-weight: 600;">${safe(title)}</p>
  ${role ? `<p style="margin: 0 0 12px; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: ${COLORS.muted};">${safe(role)}</p>` : ''}
`;

// ============================================
// USER EMAILS
// ============================================

export const userVerificationEmail = (data: EmailTemplateData): string => {
  const verifyUrl = data.verifyUrl || `${env.webOrigin}/api/v1/user/verify-email?token=${encodeURIComponent(data.token || '')}`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading(`Welcome, ${data.recipientName}`)}
      ${paragraph('Thanks for creating an account with VERGO. Please verify your email address to get started.')}
      ${primaryButton('Verify email address', verifyUrl)}
      ${linkDisplay(verifyUrl, 'Or copy this link into your browser:')}
      ${infoBox('<p style="margin: 0;">This link expires in 24 hours. If you didn\'t create an account, you can ignore this email.</p>', 'warning')}
    `),
  });
};

export const userPasswordResetEmail = (data: EmailTemplateData): string => {
  const resetUrl = data.resetUrl || `${env.webOrigin}/staff/set-password?token=${encodeURIComponent(data.token || '')}`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Reset your password')}
      ${greeting(data.recipientName)}
      ${paragraph('We received a request to reset your password. Use the button below to choose a new one.')}
      ${primaryButton('Reset password', resetUrl)}
      ${linkDisplay(resetUrl, 'Or copy this link into your browser:')}
      ${infoBox(`
        <p style="margin: 0;"><strong>This link expires in 1 hour.</strong></p>
        <p style="margin: 8px 0 0;">If you didn't ask for this, you can ignore this email. Contact us if you're concerned about your account.</p>
      `, 'danger')}
    `),
  });
};

// ============================================
// CLIENT EMAILS
// ============================================

export const clientVerificationEmail = (data: EmailTemplateData): string => {
  const verifyUrl = data.verifyUrl || `${env.webOrigin}/api/v1/clients/verify-email?token=${encodeURIComponent(data.token || '')}`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading(`Welcome, ${data.recipientName}`)}
      ${htmlParagraph(`Thanks for registering <strong>${safe(data.companyName)}</strong> with VERGO.`)}
      ${paragraph('Please verify your email address to continue with your registration.')}
      ${primaryButton('Verify email address', verifyUrl)}
      ${linkDisplay(verifyUrl, 'Or copy this link into your browser:')}
      ${contentCard(`
        ${cardHeading('What happens next')}
        ${orderedList([
          'Verify your email with the button above',
          'Our team reviews your registration',
          'We email you once it is approved',
          'Send us your dates and we come back with a price',
        ])}
      `)}
      ${infoBox(`
        <p style="margin: 0;"><strong>This link expires in 24 hours.</strong></p>
        <p style="margin: 8px 0 0;">If you didn't register a business account, you can ignore this email.</p>
      `, 'warning')}
    `),
  });
};

export const clientPasswordResetEmail = (data: EmailTemplateData): string => {
  const resetUrl = data.resetUrl || `${env.webOrigin}/reset-password?token=${encodeURIComponent(data.token || '')}&type=client`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Reset your password')}
      ${greeting(data.recipientName)}
      ${htmlParagraph(`We received a request to reset the password for your <strong>${safe(data.companyName)}</strong> business account. Use the button below to choose a new one.`)}
      ${primaryButton('Reset password', resetUrl)}
      ${linkDisplay(resetUrl, 'Or copy this link into your browser:')}
      ${infoBox(`
        <p style="margin: 0;"><strong>This link expires in 1 hour.</strong></p>
        <p style="margin: 8px 0 0;">If you didn't ask for this, you can ignore this email. Contact us if you're concerned about your account.</p>
      `, 'danger')}
    `),
  });
};

export const clientApprovalEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Your account is approved')}
      ${greeting(data.recipientName)}
      ${htmlParagraph(`Your business account for <strong>${safe(data.companyName)}</strong> has been approved.`)}
      ${paragraph('We will be in touch directly about staffing for your events. To request a quote, reply to this email with your dates and we will come back to you with a price.')}
      ${contentCard(`
        ${cardHeading('How it works')}
        ${listItems([
          'Tell us your event dates, venue and the roles you need',
          'We confirm availability and send you a price',
          'We staff and brief the team, and stay in contact through the event',
        ])}
      `)}
      ${paragraph('If you have any questions, reply to this email or contact us directly.')}
      ${signOff()}
    `),
  });
};

export const clientRejectionEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Your registration')}
      ${greeting(data.recipientName)}
      ${htmlParagraph(`Thank you for your interest in registering <strong>${safe(data.companyName)}</strong> with VERGO.`)}
      ${paragraph('After reviewing your application, we\'re unable to approve your business account at this time.')}
      ${data.reason ? infoBox(`<p style="margin: 0;"><strong>Reason:</strong> ${safe(data.reason)}</p>`, 'info') : ''}
      ${htmlParagraph(`If you believe this was a mistake or would like more information, contact ${emailLink(SITE.publicEmail)} and we'll be happy to discuss it.`)}
      ${signOff()}
    `),
  });
};

export const clientRegistrationNotificationEmail = (data: EmailTemplateData): string => {
  const adminUrl = data.adminUrl || `${env.webOrigin}/admin-clients`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('New client registration')}
      ${contentCard(detailTable([
        ['Company', data.companyName],
        ['Contact', data.contactName],
        ['Email', data.email, data.email ? emailLink(data.email) : undefined],
        ['Industry', data.industry],
      ]))}
      ${infoBox('<p style="margin: 0;">The client must still verify their email before approval.</p>', 'warning')}
      ${primaryButton('View in admin', adminUrl)}
    `),
  });
};

export const jobSubmissionNotificationEmail = (data: EmailTemplateData): string => {
  const adminUrl = data.adminUrl || `${env.webOrigin}/admin-jobs`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('New job listing submitted')}
      ${contentCard(detailTable([
        ['Company', data.companyName],
        ['Poster email', data.email, data.email ? emailLink(data.email) : undefined],
        ['Job title', data.jobTitle],
        ['Role', data.roleName],
        ['Location', data.jobLocation],
        ['Pay rate', data.payRate ? `£${data.payRate}/hr` : undefined],
        ['Apply URL', data.externalUrl, data.externalUrl ? `<a href="${safe(data.externalUrl)}">${safe(data.externalUrl)}</a>` : undefined],
      ]))}
      ${primaryButton('Review in admin', adminUrl)}
    `),
  });
};

export const jobApprovalEmail = (data: EmailTemplateData): string => {
  const jobUrl = data.jobUrl || `${env.webOrigin}/jobs`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Your job listing is now live')}
      ${greeting()}
      ${htmlParagraph(`Your job listing for <strong>${safe(data.jobTitle)}</strong> is now live on VERGO.`)}
      ${primaryButton('View the listing', jobUrl)}
      ${linkDisplay(jobUrl, 'Direct link:')}
      ${paragraph('Applicants can now view the role and apply through the job board.')}
      ${signOff()}
    `),
  });
};

export const jobRejectionEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Your VERGO job listing')}
      ${greeting()}
      ${htmlParagraph(`Thank you for submitting <strong>${safe(data.jobTitle)}</strong> to VERGO.`)}
      ${paragraph('We are unable to publish this listing in its current form.')}
      ${data.reason ? infoBox(`<p style="margin: 0;"><strong>Reason:</strong> ${safe(data.reason)}</p>`, 'info') : ''}
      ${htmlParagraph(`You are welcome to revise and resubmit the listing, or contact ${emailLink(SITE.publicEmail)} if you would like to discuss it.`)}
      ${signOff()}
    `),
  });
};

// ============================================
// APPLICATION EMAILS
// ============================================

function applicationAdminUrl(applicationId?: string) {
  return applicationId
    ? `${env.webOrigin}/admin?applicationId=${encodeURIComponent(applicationId)}`
    : `${env.webOrigin}/admin`;
}

export const applicationNotificationEmail = (data: EmailTemplateData): string => {
  const adminUrl = data.adminUrl || applicationAdminUrl(data.applicationId);

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('New job application')}
      ${contentCard(detailTable([
        ['Applicant', data.applicantName],
        ['Email', data.email, data.email ? emailLink(data.email) : undefined],
        ['Phone', data.phone],
        ['Roles', data.roles?.length ? data.roles.join(', ') : undefined],
        ['CV', data.cvFileName],
      ]))}
      ${primaryButton('View in admin', adminUrl)}
      ${data.applicationId ? smallPrint(`Application ${mono(data.applicationId)}`) : ''}
    `),
  });
};

export const applicationConfirmationEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Application received')}
      ${greeting(data.recipientName)}
      ${paragraph('Thank you for applying to join the team at VERGO.')}
      ${contentCard(`
        ${cardHeading('You applied for')}
        ${listItems(data.roles || [])}
        ${data.applicationId ? `<p style="margin: 0; font-size: 12px; color: ${COLORS.muted};">Reference ${mono(data.applicationId)}</p>` : ''}
      `)}
      ${infoBox(`
        ${cardHeading('What happens next')}
        ${listItems([
          'We review your application within 48 hours',
          'If you are shortlisted, we contact you within 2 weeks',
          'Successful candidates are invited to an interview',
        ])}
      `, 'success')}
      ${paragraph('If you have any questions, reply to this email.')}
      ${signOff()}
    `),
  });
};

export const jobApplicationNotificationEmail = (data: EmailTemplateData): string => {
  const adminUrl = `${env.webOrigin}/admin-job-applications`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('New job application')}
      ${contentCard(detailTable([
        ['Job', data.jobTitle],
        ['Applicant', data.applicantName],
        ['Email', data.email, data.email ? emailLink(data.email) : undefined],
      ]))}
      ${primaryButton('View in admin', adminUrl)}
    `),
  });
};

export const jobApplicationConfirmationEmail = (data: EmailTemplateData): string => {
  const dateStr = data.eventDate
    ? new Date(data.eventDate).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : 'TBC';

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Application received')}
      ${greeting(data.recipientName)}
      ${paragraph('We\'ve received your application for:')}
      ${accentCard(`
        ${shiftTitle(data.jobTitle)}
        ${detailTable([
          ['Where', data.jobLocation],
          ['Date', dateStr],
        ])}
      `)}
      ${paragraph('We\'ll be in touch within 48 hours if you\'re selected.')}
    `),
  });
};

// ============================================
// SHIFT OUTCOME EMAILS (worker receives from admin)
// ============================================

const formatShiftDate = (value: Date | string | null | undefined): string =>
  value
    ? new Date(value).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : 'TBC';

const formatPay = (data: EmailTemplateData): string => {
  if (data.payRate == null) return '';
  const suffix = data.payType === 'HOURLY' ? ' per hour' : data.payType === 'DAILY' ? ' per day' : '';
  return `£${Number(data.payRate).toFixed(2)}${suffix}`;
};

export const userLoginLinkEmail = (data: { recipientName?: string; token: string; minutes: number }): string => {
  const url = `${env.webOrigin}/staff/login-link?token=${encodeURIComponent(data.token)}`;
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Your login link')}
      ${greeting(data.recipientName)}
      ${paragraph(`Use the button to log in to your VERGO account. It works once, for ${data.minutes} minutes.`)}
      ${primaryButton('Log me in', url)}
      ${paragraph("Didn't ask for this? You can ignore it. Nobody can log in without this email.")}
      ${signOff('Thanks,')}
    `),
  });
};

export const shiftConfirmedEmail = (data: EmailTemplateData): string => {
  const shiftStr = data.shiftStart && data.shiftEnd ? `${data.shiftStart} – ${data.shiftEnd}` : 'TBC';
  const pay = formatPay(data);

  return composeEmail({
    body: emailBody(`
      ${sectionHeading("You're confirmed for this shift")}
      ${greeting(data.recipientName)}
      ${paragraph("You've been confirmed for the following shift. Please add it to your calendar now.")}
      ${accentCard(`
        ${shiftTitle(data.jobTitle, data.roleName)}
        ${detailTable([
          ['Date', formatShiftDate(data.eventDate)],
          ['Time', shiftStr],
          ['Where', data.venue || data.jobLocation],
          ['Pay', pay || undefined],
        ])}
      `)}
      ${infoBox('<p style="margin: 0;"><strong>Can no longer make it?</strong> Let us know as soon as possible so we can find cover. Reply to this email or message us on WhatsApp.</p>', 'warning')}
      ${paragraph('We will be in contact before the day with anything else you need: uniform, the exact meeting point and who to ask for on arrival.')}
      ${signOff('See you there,')}
    `),
  });
};

export const shiftNotSelectedEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Update on your application')}
      ${greeting(data.recipientName)}
      ${htmlParagraph(`Thank you for applying for <strong>${safe(data.jobTitle)}</strong>. On this occasion you haven't been selected for the shift.`)}
      ${paragraph("This isn't a reflection on your application. Shifts often come down to availability and the mix of roles a client needs on the day. You remain on the VERGO roster and we will be in contact as other shifts come up that suit you.")}
      ${signOff()}
    `),
  });
};

// ============================================
// RIGHT TO WORK REQUEST (hired applicant receives from admin)
//
// Both routes are offered to every recipient so they self-select. Never
// narrow this by nationality or name — checking selectively is unlawful
// discrimination under the Home Office code of practice.
// ============================================

export const rightToWorkRequestEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('One last step before your first shift')}
      ${greeting(data.recipientName)}
      ${paragraph("We'd like to welcome you onto the VERGO roster. Before we can book you onto a shift, we're required by law to check that you're allowed to work in the UK. We do this for everyone we take on, without exception.")}
      ${htmlParagraph('There are two ways to complete it. Please use whichever applies to you. In both cases, <strong>reply to this email</strong>:')}
      ${accentCard(`
        <p style="margin: 0 0 6px; font-weight: 600;">If you hold a British or Irish passport</p>
        <p style="margin: 0 0 6px;">We need to see the original document in person before your first shift. An expired passport is still acceptable for this.</p>
        <p style="margin: 0;"><strong>Reply to this email</strong> letting us know when you're free, and we'll arrange a short appointment.</p>
      `)}
      ${accentCard(`
        <p style="margin: 0 0 6px; font-weight: 600;">If you have any other status</p>
        <p style="margin: 0 0 6px;">This includes settled or pre-settled status, a visa, or a BRP. You can generate a share code in a few minutes at <strong>gov.uk/prove-right-to-work</strong>.</p>
        <p style="margin: 0;"><strong>Reply to this email</strong> with your <strong>share code</strong> and your <strong>date of birth</strong>, and we'll verify it remotely. No appointment needed.</p>
      `)}
      ${paragraph("Not sure which applies to you? Reply to this email and we'll help you work it out.")}
      ${infoBox('<p style="margin: 0;">We can\'t confirm you for a shift until this is complete, so getting it done early means you won\'t miss out on work.</p>', 'warning')}
      ${paragraph('We keep a copy of your document for as long as the law requires. It is stored securely and used only for this check.')}
      ${signOff('Looking forward to working with you,')}
    `),
  });
};

// ============================================
// APPLICANT MESSAGE (written by admin in the pipeline)
//
// The admin's words go out as typed: escaped, a blank line starts a new
// paragraph, a single line break stays a line break.
// ============================================

export const applicantMessageEmail = (data: EmailTemplateData): string => {
  const paragraphs = String(data.message || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => htmlParagraph(block.split('\n').map((line) => safe(line)).join('<br>')))
    .join('\n');

  return composeEmail({
    body: emailBody(paragraphs),
  });
};

// ============================================
// ENQUIRY EMAILS
// ============================================

export const staffRequestEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('New staff request')}
      ${contentCard(detailTable([
        ['From', data.name],
        ['Email', data.email, data.email ? emailLink(data.email) : undefined],
        ['Phone', data.phone],
        ['Company', data.company],
        ['Event date', data.date || 'TBC / flexible'],
        ['Staff needed', data.staffCount],
        ['Roles', data.roles?.length ? data.roles.join(', ') : undefined],
      ]))}
      ${data.message ? contentCard(`<p style="margin: 0; white-space: pre-wrap;">${safe(data.message)}</p>`, 'Details') : ''}
      ${infoBox('<p style="margin: 0;"><strong>Action:</strong> send a quote within 24 hours.</p>', 'warning')}
    `),
  });
};

export const generalEnquiryEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('New enquiry')}
      ${contentCard(detailTable([
        ['From', data.name],
        ['Email', data.email, data.email ? emailLink(data.email) : undefined],
        ['Subject', data.subject],
      ]))}
      ${contentCard(`<p style="margin: 0; white-space: pre-wrap;">${safe(data.message)}</p>`, 'Message')}
    `),
  });
};

// ============================================
// JOB INVITE EMAIL (worker receives from admin)
// ============================================

export const jobInviteEmail = (data: EmailTemplateData): string => {
  const dateStr = data.eventDate
    ? new Date(data.eventDate).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : 'TBC';
  const shiftStr = data.shiftStart && data.shiftEnd ? `${data.shiftStart} – ${data.shiftEnd}` : 'TBC';

  return composeEmail({
    body: emailBody(`
      ${sectionHeading("You've been invited to a shift")}
      ${greeting(data.recipientName)}
      ${paragraph('We have picked you for the following shift. Reply to this email to accept or decline.')}
      ${accentCard(`
        ${shiftTitle(data.jobTitle, data.roleName)}
        ${detailTable([
          ['Date', dateStr],
          ['Time', shiftStr],
          ['Where', data.jobLocation],
        ])}
      `)}
      ${data.adminNote ? infoBox(`<p style="margin: 0;"><strong>Note from VERGO:</strong> ${safe(data.adminNote)}</p>`, 'info') : ''}
      ${paragraph('Please reply as soon as you can to let us know either way. Places are limited, and we will be in contact to confirm once you have.')}
      ${signOff()}
    `),
  });
};

// ============================================
// BOOKING REVIEW REQUEST (client receives after completion)
// ============================================

/** Two lines and a link: sent by hand from the admin panel after a booking. */
export const bookingReviewRequestEmail = (data: EmailTemplateData): string => {
  const dateStr = data.eventDate
    ? new Date(data.eventDate).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
    : 'your recent event';

  return composeEmail({
    body: emailBody(`
      ${greeting(data.recipientName)}
      ${paragraph(`Thank you for booking VERGO for ${dateStr}. If the team did a good job, a Google review helps us more than anything.`)}
      ${htmlParagraph(`<a href="${safe(data.reviewUrl)}">Leave a Google review</a>`)}
      ${signOff('Thanks,', 'Will, VERGO Staffing')}
    `),
  });
};

// ============================================
// ROSTER APPROVAL EMAIL
// ============================================

export const rosterApprovalEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Welcome to the VERGO roster')}
      ${greeting(data.recipientName)}
      ${paragraph("You've been approved to join the VERGO roster. You're on the books and we'll be in contact as shifts come up that suit you.")}
      ${contentCard(`
        ${cardHeading('What happens from here')}
        ${listItems([
          'We email you when a shift matches your roles and availability',
          'Reply to accept, and we confirm you on it',
          'We send the venue, timings and uniform before the day',
        ])}
      `)}
      ${data.resetUrl ? `
        ${paragraph('You also have a staff login on our website, where you keep your details up to date. Choose your password to get in:')}
        ${primaryButton('Set my password', data.resetUrl)}
        ${linkDisplay(data.resetUrl, 'Or copy this link into your browser:')}
        ${infoBox(`<p style="margin: 0;">Sign in with ${safe(data.email || 'this email address')}. The link works for 7 days and only once; after that, use "Forgot password" on the login page.</p>`, 'info')}
      ` : ''}
      ${paragraph('If your availability changes, or there are venues or types of work you would rather we put you forward for, reply to this email and let us know.')}
      ${signOff('Welcome aboard,')}
    `),
  });
};

/** From Ops: a worker's invitation to set up their staff login. */
export const staffLoginInviteEmail = (data: { recipientName: string; email: string; url: string; expiresOn: string; hasPassword?: boolean }): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Your VERGO staff login')}
      ${greeting(data.recipientName)}
      ${paragraph(data.hasPassword
        ? 'Here is a link to your staff profile on the VERGO website. It signs you in, and you can choose a new password on the way or keep the one you have. Then check your details are up to date: your phone number, the work you want, and who to call in an emergency.'
        : 'We have set up a staff login for you on the VERGO website. Choose a password and you are signed in to your profile, where you can keep your details up to date: your phone number, the work you want, and who to call in an emergency.')}
      ${primaryButton(data.hasPassword ? 'Open my profile' : 'Set my password', data.url)}
      ${linkDisplay(data.url, 'Or copy this link into your browser:')}
      ${infoBox(`<p style="margin: 0;">You sign in with ${safe(data.email)}. This link is personal to you and works once, until ${safe(data.expiresOn)}. After that, use "Forgot password" on the login page, or reply and we will send a new one.</p>`, 'info')}
      ${signOff('Thanks,')}
    `),
  });
};

// ============================================
// DOCUMENTS (VERGO Ops)
// ============================================

/** A secure link to a worker's documents or a client's Terms of Business. */
export const documentLinkEmail = (data: { recipientName: string; kind: 'worker' | 'client'; url: string; expiresOn: string }): string => {
  const worker = data.kind === 'worker';
  return composeEmail({
    body: emailBody(`
      ${sectionHeading(worker ? 'Your VERGO employment documents' : 'VERGO Staffing Terms of Business')}
      ${greeting(data.recipientName)}
      ${paragraph(worker
        ? 'Before your first shift we need you to read your Key Information Document and then read and agree your VERGO Zero-Hours Employment Agreement. It takes a few minutes, and you can download or print both.'
        : 'Please read our Terms of Business for Temporary Staff Supply and, if you are authorised to, accept them on behalf of your business. We need them accepted before staff are supplied.')}
      ${primaryButton(worker ? 'Open my documents' : 'Open the Terms of Business', data.url)}
      ${infoBox(`<p style="margin: 0;">This link is personal to ${worker ? 'you' : 'your business'}. Please do not forward it. It works until ${safe(data.expiresOn)}; after that, reply and we will send a new one.</p>`, 'info')}
      ${paragraph('Any questions, reply to this email.')}
      ${signOff('Thanks,')}
    `),
  });
};
