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
  detailRow,
  emailLink,
  linkDisplay,
  paragraph,
} from './components';

/*
 * Worker- and client-facing emails do not link to a sign-in page. They used to
 * point at `${webOrigin}/portal-login` and `${webOrigin}/client-login`, neither
 * of which has ever existed, so every "Log In to VERGO" button landed on a 404.
 * There is no web portal, so these emails now say we will be in contact and ask
 * people to reply — which is how the work is actually arranged. Admin-facing
 * emails still link into the admin panel, which does exist.
 */

// ============================================
// USER EMAILS
// ============================================

export const userVerificationEmail = (data: EmailTemplateData): string => {
  const verifyUrl = data.verifyUrl || `${env.webOrigin}/api/v1/user/verify-email?token=${encodeURIComponent(data.token || '')}`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading(`Welcome, ${data.recipientName}!`)}
      ${paragraph('Thanks for creating an account with VERGO. Please verify your email address to get started.')}
      ${primaryButton('Verify Email Address', verifyUrl)}
      ${linkDisplay(verifyUrl, 'Or copy this link into your browser:')}
      ${infoBox('<p style="margin: 0; font-size: 14px;">This link will expire in 24 hours. If you didn\'t create an account, you can ignore this email.</p>', 'warning')}
    `),
  });
};

export const userPasswordResetEmail = (data: EmailTemplateData): string => {
  const resetUrl = data.resetUrl || `${env.webOrigin}/staff/set-password?token=${encodeURIComponent(data.token || '')}`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Password Reset Request')}
      <p>Hi ${safe(data.recipientName)},</p>
      ${paragraph('We received a request to reset your password. Click the button below to create a new password:')}
      ${primaryButton('Reset Password', resetUrl)}
      ${linkDisplay(resetUrl, 'Or copy this link into your browser:')}
      ${infoBox(`
        <p style="margin: 0; font-size: 14px;"><strong>This link expires in 1 hour.</strong></p>
        <p style="margin: 10px 0 0 0; font-size: 14px;">If you didn't request this reset, please ignore this email or contact us if you're concerned about your account security.</p>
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
      ${sectionHeading(`Welcome, ${data.recipientName}!`)}
      <p>Thanks for registering <strong>${safe(data.companyName)}</strong> with VERGO.</p>
      ${paragraph('Please verify your email address to continue with your registration.')}
      ${primaryButton('Verify Email Address', verifyUrl)}
      ${linkDisplay(verifyUrl, 'Or copy this link into your browser:')}
      ${infoBox(`
        <h4 style="margin: 0 0 10px 0; color: #0066cc;">What happens next?</h4>
        ${orderedList([
          'Click the button above to verify your email',
          'Our team will review your registration',
          'Once approved, you\'ll receive an email confirmation',
          'Log in and start requesting staffing quotes!',
        ])}
      `, 'info')}
      ${infoBox(`
        <p style="margin: 0; font-size: 14px;"><strong>This link expires in 24 hours.</strong></p>
        <p style="margin: 10px 0 0 0; font-size: 14px;">If you didn't register for a business account, you can safely ignore this email.</p>
      `, 'warning')}
    `),
  });
};

export const clientPasswordResetEmail = (data: EmailTemplateData): string => {
  const resetUrl = data.resetUrl || `${env.webOrigin}/reset-password?token=${encodeURIComponent(data.token || '')}&type=client`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Password Reset Request')}
      <p>Hi ${safe(data.recipientName)},</p>
      <p>We received a request to reset the password for your <strong>${safe(data.companyName)}</strong> business account.</p>
      ${paragraph('Click the button below to create a new password:')}
      ${primaryButton('Reset Password', resetUrl)}
      ${linkDisplay(resetUrl, 'Or copy this link into your browser:')}
      ${infoBox(`
        <p style="margin: 0; font-size: 14px;"><strong>This link expires in 1 hour.</strong></p>
        <p style="margin: 10px 0 0 0; font-size: 14px;">If you didn't request this reset, please ignore this email or contact us if you're concerned about your account security.</p>
      `, 'danger')}
    `),
  });
};

export const clientApprovalEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Welcome to VERGO!', '🎉')}
      <p>Hi ${safe(data.recipientName)},</p>
      <p>Great news! Your business account for <strong>${safe(data.companyName)}</strong> has been approved.</p>
      ${paragraph('We will be in touch directly about staffing for your events. To request a quote, just reply to this email or send us your dates and we will come back to you with a price.')}
      ${contentCard(`
        <h4 style="margin: 0 0 15px 0; color: #2c3e2f;">What happens next:</h4>
        ${listItems([
          'Tell us your event dates, venue and the roles you need',
          'We confirm availability and send you a price',
          'We staff and brief the team, and stay in contact through the event',
        ])}
      `)}
      ${paragraph('If you have any questions, feel free to reply to this email or contact us directly.')}
      <p>Best regards,<br><strong>The VERGO Team</strong></p>
    `),
  });
};

export const clientRejectionEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Account Registration Update')}
      <p>Hi ${safe(data.recipientName)},</p>
      <p>Thank you for your interest in registering <strong>${safe(data.companyName)}</strong> with VERGO.</p>
      ${paragraph('After reviewing your application, we\'re unable to approve your business account at this time.')}
      ${data.reason ? infoBox(`<p style="margin: 0; color: #333;"><strong>Reason:</strong> ${safe(data.reason)}</p>`, 'info') : ''}
      ${paragraph(`If you believe this was a mistake or would like more information, please contact ${emailLink(SITE.publicEmail)} and we\'ll be happy to discuss further.`)}
      <p>Best regards,<br><strong>The VERGO Team</strong></p>
    `),
  });
};

export const clientRegistrationNotificationEmail = (data: EmailTemplateData): string => {
  const adminUrl = data.adminUrl || `${env.webOrigin}/admin-clients`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('New Client Registration')}
      ${contentCard(`
        ${detailRow('Company', data.companyName)}
        ${detailRow('Contact', data.contactName)}
        <p><strong>Email:</strong> ${emailLink(data.email || '')}</p>
        ${data.industry ? detailRow('Industry', data.industry) : ''}
      `)}
      ${infoBox('<p style="margin: 0;">The client must still verify their email before approval.</p>', 'warning')}
      ${primaryButton('View in Admin', adminUrl)}
    `),
  });
};

export const jobSubmissionNotificationEmail = (data: EmailTemplateData): string => {
  const adminUrl = data.adminUrl || `${env.webOrigin}/admin-jobs`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('New Job Listing Submitted')}
      ${contentCard(`
        ${detailRow('Company', data.companyName)}
        <p><strong>Poster Email:</strong> ${emailLink(data.email || '')}</p>
        ${detailRow('Job Title', data.jobTitle)}
        ${detailRow('Role', data.roleName)}
        ${detailRow('Location', data.jobLocation)}
        ${data.payRate ? detailRow('Pay Rate', `£${data.payRate}/hr`) : ''}
        ${data.externalUrl ? `<p><strong>Apply URL:</strong> <a href="${safe(data.externalUrl)}" style="color:#D4AF37;">${safe(data.externalUrl)}</a></p>` : ''}
      `)}
      ${primaryButton('Review in Admin Panel', adminUrl)}
    `),
  });
};

export const jobApprovalEmail = (data: EmailTemplateData): string => {
  const jobUrl = data.jobUrl || `${env.webOrigin}/jobs`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Your job listing is now live')}
      <p>Hi,</p>
      ${paragraph(`Your job listing for <strong>${safe(data.jobTitle)}</strong> is now live on VERGO.`)}
      ${primaryButton('View Live Listing', jobUrl)}
      ${linkDisplay(jobUrl, 'Direct link:')}
      ${paragraph('Applicants can now view the role and apply through the job board.')}
      <p>Best regards,<br><strong>The VERGO Team</strong></p>
    `),
  });
};

export const jobRejectionEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Update on your VERGO job listing')}
      <p>Hi,</p>
      ${paragraph(`Thank you for submitting <strong>${safe(data.jobTitle)}</strong> to VERGO.`)}
      ${paragraph('We are unable to publish this listing in its current form.')}
      ${data.reason ? infoBox(`<p style="margin: 0; color: #333;"><strong>Reason:</strong> ${safe(data.reason)}</p>`, 'info') : ''}
      ${paragraph(`You are welcome to revise and resubmit the listing, or contact ${emailLink(SITE.publicEmail)} if you would like to discuss it.`)}
      <p>Best regards,<br><strong>The VERGO Team</strong></p>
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
      ${sectionHeading('New Job Application', '📋')}
      ${contentCard(`
        ${detailRow('Applicant', data.applicantName)}
        ${detailRow('Email', data.email)}
        ${data.phone ? detailRow('Phone', data.phone) : ''}
      `)}
      ${data.roles?.length ? contentCard(`
        <h3 style="margin-top: 0; color: #2c3e2f;">Roles Applied For:</h3>
        ${listItems(data.roles)}
      `) : ''}
      ${data.cvFileName ? contentCard(`<p style="margin: 0;"><strong>CV:</strong> ${safe(data.cvFileName)}</p>`) : ''}
      ${primaryButton('📄 View in Admin Panel', adminUrl)}
      ${infoBox(`<p style="margin: 0; font-size: 12px; color: #333;"><strong>Application ID:</strong> ${safe(data.applicationId)}</p>`, 'info')}
    `),
  });
};

export const applicationConfirmationEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Application Received', '✅')}
      <p>Hi ${safe(data.recipientName)},</p>
      ${paragraph('Thank you for applying to join our team at VERGO!')}
      ${contentCard(`
        <p style="margin-top: 0;"><strong>You applied for:</strong></p>
        ${listItems(data.roles || [])}
        <p style="margin-bottom: 0; font-size: 12px; color: #666;">Reference: ${safe(data.applicationId)}</p>
      `)}
      ${infoBox(`
        <h3 style="margin-top: 0; color: #155724;">What happens next?</h3>
        ${listItems([
          'We\'ll review your application within 48 hours',
          'If shortlisted, we\'ll contact you within 2 weeks',
          'Successful candidates will be invited for an interview',
        ])}
      `, 'success')}
      ${paragraph('We appreciate your interest in VERGO. If you have any questions, feel free to reply to this email.')}
      <p style="margin-bottom: 0;">Best regards,<br><strong>The VERGO Team</strong></p>
    `),
  });
};

export const jobApplicationNotificationEmail = (data: EmailTemplateData): string => {
  const adminUrl = `${env.webOrigin}/admin-job-applications`;

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('New Job Application', '📋')}
      ${contentCard(`
        ${detailRow('Job', data.jobTitle)}
        ${detailRow('Applicant', data.applicantName)}
        ${detailRow('Email', data.email)}
      `)}
      ${primaryButton('View in Admin', adminUrl)}
    `),
  });
};

export const jobApplicationConfirmationEmail = (data: EmailTemplateData): string => {
  const dateStr = data.eventDate
    ? new Date(data.eventDate).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : 'TBC';

  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Application Received!')}
      <p>Hi ${safe(data.recipientName)},</p>
      ${paragraph('We\'ve received your application for:')}
      ${accentCard(`
        <p style="margin: 0;"><strong>${safe(data.jobTitle)}</strong></p>
        <p style="margin: 5px 0 0; color: #666;">📍 ${safe(data.jobLocation)} • 📅 ${safe(dateStr)}</p>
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
      <p>Hi ${safe(data.recipientName || 'there')},</p>
      ${paragraph(`Tap the button to log in to your VERGO account. It works once, for ${data.minutes} minutes.`)}
      ${primaryButton('Log me in', url)}
      ${paragraph("Didn't ask for this? You can ignore it. Nobody can log in without this email.")}
      <p>The VERGO Team</p>
    `),
  });
};

export const shiftConfirmedEmail = (data: EmailTemplateData): string => {
  const shiftStr = data.shiftStart && data.shiftEnd ? `${data.shiftStart} – ${data.shiftEnd}` : 'TBC';
  const pay = formatPay(data);

  return composeEmail({
    body: emailBody(`
      ${sectionHeading("You're confirmed for this shift", '✅')}
      <p>Hi ${safe(data.recipientName)},</p>
      ${paragraph("Good news — you've been confirmed for the following shift. Please add it to your calendar now.")}
      ${accentCard(`
        <p style="margin: 0 0 6px; font-size: 17px; font-weight: 700;">${safe(data.jobTitle)}</p>
        <p style="margin: 0 0 4px; color: #888; font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px;">${safe(data.roleName)}</p>
        <p style="margin: 10px 0 4px;">📅 ${safe(formatShiftDate(data.eventDate))}</p>
        <p style="margin: 0 0 4px;">⏰ ${safe(shiftStr)}</p>
        <p style="margin: 0 0 4px;">📍 ${safe(data.venue || data.jobLocation)}</p>
        ${pay ? `<p style="margin: 0;">💷 ${safe(pay)}</p>` : ''}
      `)}
      ${infoBox('<p style="margin: 0;"><strong>Can no longer make it?</strong> Let us know as soon as possible so we can find cover — reply to this email or message us on WhatsApp.</p>', 'warning')}
      ${paragraph('We will be in contact before the day with anything else you need — uniform, exact meeting point and who to ask for on arrival.')}
      <p>See you there,<br><strong>The VERGO Team</strong></p>
    `),
  });
};

export const shiftNotSelectedEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Update on your application')}
      <p>Hi ${safe(data.recipientName)},</p>
      ${paragraph(`Thank you for applying for <strong>${safe(data.jobTitle)}</strong>. On this occasion you haven't been selected for the shift.`)}
      ${paragraph("This isn't a reflection on your application — shifts often come down to availability and the specific mix of roles a client needs on the day. You remain on the VERGO roster and we will be in contact as other shifts come up that suit you.")}
      <p>Best regards,<br><strong>The VERGO Team</strong></p>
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
      ${sectionHeading('One last step before your first shift', '📄')}
      <p>Hi ${safe(data.recipientName)},</p>
      ${paragraph("Great news — we'd like to welcome you onto the VERGO roster. Before we can book you onto a shift, we're required by law to check that you're allowed to work in the UK. We do this for everyone we take on, without exception.")}
      ${paragraph('There are two ways to complete it. Please use whichever applies to you — in both cases, <strong>simply reply to this email</strong>:')}
      ${accentCard(`
        <p style="margin: 0 0 6px; font-weight: 600;">If you hold a British or Irish passport</p>
        <p style="margin: 0 0 6px;">We need to see the original document in person before your first shift. An expired passport is still acceptable for this.</p>
        <p style="margin: 0;"><strong>Reply to this email</strong> letting us know when you're free, and we'll arrange a short appointment.</p>
      `)}
      ${accentCard(`
        <p style="margin: 0 0 6px; font-weight: 600;">If you have any other status</p>
        <p style="margin: 0 0 6px;">This includes settled or pre-settled status, a visa, or a BRP. You can generate a share code in a few minutes at <strong>gov.uk/prove-right-to-work</strong>.</p>
        <p style="margin: 0;"><strong>Reply to this email</strong> with your <strong>share code</strong> and your <strong>date of birth</strong>, and we'll verify it remotely — no appointment needed.</p>
      `)}
      ${paragraph("Not sure which applies to you? Reply to this email and we'll help you work it out.")}
      ${infoBox('<p style="margin: 0; font-size: 14px;">We can\'t confirm you for a shift until this is complete, so getting it done early means you won\'t miss out on work.</p>', 'warning')}
      ${paragraph('We keep a copy of your document for as long as the law requires. It is stored securely and used only for this check.')}
      <p>Looking forward to working with you,<br><strong>The VERGO Team</strong></p>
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
    .map((block) => `<p>${block.split('\n').map((line) => safe(line)).join('<br>')}</p>`)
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
      ${sectionHeading('New Staff Request', '👥')}
      ${contentCard(`
        ${detailRow('From', data.name)}
        <p><strong>Email:</strong> ${emailLink(data.email || '')}</p>
        ${data.phone ? detailRow('Phone', data.phone) : ''}
        ${detailRow('Company', data.company)}
        ${data.date ? detailRow('Event Date', data.date) : '<p><strong>Event Date:</strong> TBC / Flexible</p>'}
        ${detailRow('Staff Needed', data.staffCount)}
      `)}
      ${data.roles?.length ? contentCard(`
        <h3 style="margin-top: 0; color: #2c3e2f;">Roles Required:</h3>
        ${listItems(data.roles)}
      `) : ''}
      ${contentCard(`
        <h3 style="margin-top: 0; color: #2c3e2f;">Additional Details:</h3>
        <p style="white-space: pre-wrap;">${safe(data.message)}</p>
      `)}
      ${infoBox('<p style="margin: 0;"><strong>⏰ Action Required:</strong> Send quote within 24 hours</p>', 'warning')}
    `),
  });
};

export const generalEnquiryEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('New General Enquiry', '💬')}
      ${contentCard(`
        ${detailRow('From', data.name)}
        <p><strong>Email:</strong> ${emailLink(data.email || '')}</p>
        ${detailRow('Subject', data.subject)}
      `)}
      ${contentCard(`
        <h3 style="margin-top: 0; color: #2c3e2f;">Message:</h3>
        <p style="white-space: pre-wrap;">${safe(data.message)}</p>
      `)}
    `),
  });
};

// ============================================
// ROSTER APPROVAL EMAIL
// ============================================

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
      ${sectionHeading("You've been invited to a shift", '📋')}
      <p>Hi ${safe(data.recipientName)},</p>
      ${paragraph('VERGO has personally selected you for the following opportunity. Reply to this email to accept or decline.')}
      ${accentCard(`
        <p style="margin: 0 0 6px; font-size: 17px; font-weight: 700;">${safe(data.jobTitle)}</p>
        <p style="margin: 0 0 4px; color: #888; font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px;">${safe(data.roleName)}</p>
        <p style="margin: 10px 0 4px;">📅 ${safe(dateStr)}</p>
        <p style="margin: 0 0 4px;">⏰ ${safe(shiftStr)}</p>
        <p style="margin: 0;">📍 ${safe(data.jobLocation)}</p>
      `)}
      ${data.adminNote ? infoBox(`<p style="margin: 0;"><strong>Note from VERGO:</strong> ${safe(data.adminNote)}</p>`, 'info') : ''}
      ${paragraph('Please reply as soon as you can to let us know either way — spots are limited, and we will be in contact to confirm once you have.')}
      <p>Best regards,<br><strong>The VERGO Team</strong></p>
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
      <p>Hi ${safe(data.recipientName)},</p>
      ${paragraph(`Thank you for booking VERGO for ${safe(dateStr)}. If the team did a good job, a Google review helps us more than anything.`)}
      <p><a href="${safe(data.reviewUrl)}">Leave a Google review</a></p>
      <p>Will<br><strong>VERGO Staffing</strong></p>
    `),
  });
};

export const rosterApprovalEmail = (data: EmailTemplateData): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Welcome to the VERGO Roster!', '🎉')}
      <p>Hi ${safe(data.recipientName)},</p>
      ${paragraph("Great news — you've been approved to join the VERGO roster. You're on the books and we'll be in contact as shifts come up that suit you.")}
      ${paragraph('What happens from here:')}
      ${listItems([
        'We email you when a shift matches your roles and availability',
        'Reply to accept, and we confirm you on it',
        'We send the venue, timings and uniform before the day',
      ])}
      ${data.resetUrl ? `
        ${paragraph('You also have a staff login on our website, where you keep your details up to date. Choose your password to get in:')}
        ${primaryButton('Set my password', data.resetUrl)}
        ${linkDisplay(data.resetUrl, 'Or copy this link into your browser:')}
        ${infoBox(`<p style="margin: 0; font-size: 14px;">Sign in with ${safe(data.email || 'this email address')}. The link works for 7 days and only once; after that, use "Forgot password" on the login page.</p>`, 'info')}
      ` : ''}
      ${paragraph('If your availability changes, or there are venues or types of work you would rather we put you forward for, just reply to this email and let us know.')}
      <p>Welcome aboard!<br><strong>The VERGO Team</strong></p>
    `),
  });
};

/** From Ops: a worker's invitation to set up their staff login. */
export const staffLoginInviteEmail = (data: { recipientName: string; email: string; url: string; expiresOn: string; hasPassword?: boolean }): string => {
  return composeEmail({
    body: emailBody(`
      ${sectionHeading('Your VERGO staff login')}
      <p>Hi ${safe(data.recipientName)},</p>
      ${paragraph(data.hasPassword
        ? 'Here is a link to your staff profile on the VERGO website. It signs you in, and you can choose a new password on the way or keep the one you have. Then check your details are up to date: your phone number, the work you want, and who to call in an emergency.'
        : 'We have set up a staff login for you on the VERGO website. Choose a password and you are signed in to your profile, where you can keep your details up to date: your phone number, the work you want, and who to call in an emergency.')}
      ${primaryButton(data.hasPassword ? 'Open my profile' : 'Set my password', data.url)}
      ${linkDisplay(data.url, 'Or copy this link into your browser:')}
      ${infoBox(`<p style="margin: 0; font-size: 14px;">You sign in with ${safe(data.email)}. This link is personal to you and works once, until ${safe(data.expiresOn)}. After that, use "Forgot password" on the login page, or reply and we will send a new one.</p>`, 'info')}
      <p>Thanks,<br><strong>The VERGO Team</strong></p>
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
      <p>Hi ${safe(data.recipientName)},</p>
      ${paragraph(worker
        ? 'Before your first shift we need you to read your Key Information Document and then read and agree your VERGO Zero-Hours Employment Agreement. It takes a few minutes, and you can download or print both.'
        : 'Please read our Terms of Business for Temporary Staff Supply and, if you are authorised to, accept them on behalf of your business. We need them accepted before staff are supplied.')}
      ${primaryButton(worker ? 'Open my documents' : 'Open the Terms of Business', data.url)}
      ${infoBox(`<p style="margin: 0; font-size: 14px;">This link is personal to ${worker ? 'you' : 'your business'}. Please do not forward it. It works until ${safe(data.expiresOn)}; after that, reply and we will send a new one.</p>`, 'info')}
      ${paragraph('Any questions, just reply to this email.')}
      <p>Thanks,<br><strong>The VERGO Team</strong></p>
    `),
  });
};
