// Email service type definitions

export interface EmailResult {
  id: string;
  success: boolean;
  error?: string;
}

export interface SendEmailOptions {
  to: string | string[];
  subject: string;
  html: string;
  replyTo?: string;
  tags?: Array<{ name: string; value: string }>;
  scheduledAt?: Date;
  attachments?: Array<{ filename: string; content: Buffer }>;
}

export type EmailCategory =
  | 'transactional'  // Always sent: verification, password reset
  | 'notification'   // Can unsubscribe: job status, applications
  | 'marketing';     // Can unsubscribe: promotions

export type EmailType =
  // User emails
  | 'user-verification'
  | 'user-password-reset'
  | 'user-welcome'
  // Client emails
  | 'client-verification'
  | 'client-password-reset'
  | 'client-approval'
  | 'client-rejection'
  | 'client-registration-notification'
  // Application emails
  | 'application-notification'      // To admin
  | 'application-confirmation'      // To applicant
  | 'job-submission-notification'   // To admin
  | 'job-approval'
  | 'job-rejection'
  | 'job-application-notification'  // To admin
  | 'job-application-confirmation'  // To user
  | 'shift-confirmed'               // To worker: you got the shift
  | 'shift-not-selected'            // To worker: not selected this time
  | 'right-to-work-request'         // To hired applicant: send us your RTW evidence
  | 'applicant-message'             // To applicant: a message written in the pipeline
  // Enquiry emails
  | 'staff-request'
  | 'general-enquiry'
  | 'quote-notification'            // To admin: someone priced up a job
  | 'staff-shift-alert'             // To admin: running late, or can't make a shift
  | 'shift-reminder'                // To a worker: your shift is tomorrow
  | 'user-login-link'               // To a worker: one-tap login link
  | 'quote-confirmation'            // To the person who asked
  | 'weekly-digest'                 // To admin: the Monday email (services/weeklyDigest.ts)
  // Roster
  | 'roster-approval'
  // Reminders
  | 'quote-followup'
  | 'application-review-reminder'
  | 'shift-reminder'
  // Matching / invites
  | 'job-invite'
  | 'booking-review-request'
  // VERGO Ops documents
  | 'document-link'
  | 'staff-login-invite';

export interface EmailTemplateData {
  // Common fields
  recipientName?: string;
  recipientEmail?: string;

  /** Google review link, for the review request. */
  reviewUrl?: string;

  // Verification/auth
  verifyUrl?: string;
  resetUrl?: string;
  token?: string;

  // Company/client
  companyName?: string;
  contactName?: string;
  industry?: string;

  // Application data
  applicantName?: string;
  applicationId?: string;
  roles?: string[];
  cvFileName?: string;

  // Job data
  jobTitle?: string;
  jobLocation?: string;
  roleName?: string;
  eventDate?: Date | string | null;
  adminUrl?: string;
  jobUrl?: string;
  payRate?: number;
  payType?: string;
  venue?: string;
  externalUrl?: string;

  // Enquiry data
  name?: string;
  email?: string;
  phone?: string;
  eventType?: string;
  guests?: number;
  staffCount?: number;
  subject?: string;
  message?: string;
  company?: string;
  date?: string;

  // Shift / invite
  shiftStart?: string;
  shiftEnd?: string;
  adminNote?: string;
  staffName?: string;

  // Roster approval
  tempPassword?: string;

  // Rejection
  reason?: string;

  // Unsubscribe
  unsubscribeUrl?: string;
  unsubscribeToken?: string;
}

export type InfoBoxVariant = 'warning' | 'info' | 'success' | 'danger';

export interface FooterOptions {
  showUnsubscribe?: boolean;
  unsubscribeUrl?: string;
  category?: EmailCategory;
}
