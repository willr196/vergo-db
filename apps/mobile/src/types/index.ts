/**
 * VERGO App TypeScript Types
 */

import type { NavigatorScreenParams } from '@react-navigation/native';

// ============================================
// User Types
// ============================================

export type UserType = 'jobseeker' | 'client';
export type SubscriptionTier = 'STANDARD' | 'PREMIUM';
export type MarketplaceAccessLane = 'FLEX' | 'SELECT';

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string;
  profileImage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface JobSeeker extends User {
  type: 'jobseeker';
  bio?: string;
  dateOfBirth?: string;
  address?: string;
  city?: string;
  postcode?: string;

  // Work preferences
  availability: AvailabilityStatus;
  preferredRoles: JobRole[];
  minimumHourlyRate?: number;
  maxTravelDistance?: number;

  // Documents & verification
  hasDBSCheck: boolean;
  dbsCheckDate?: string;
  nationalInsurance?: string;
  rightToWork: boolean;
  rightToWorkDocument?: string;

  // Experience
  yearsExperience: number;
  skills: string[];
  previousEmployers?: string[];

  // Stats
  completedJobs: number;
  rating?: number;
}

export interface ClientCompany {
  type: 'client';
  id: string;
  email: string;
  companyName: string;
  contactFirstName: string;
  contactLastName: string;
  phone?: string;
  logo?: string;

  // Company details
  description?: string;
  website?: string;
  address?: string;
  city?: string;
  postcode?: string;

  // Marketplace subscription
  subscriptionTier?: SubscriptionTier;
  subscriptionStatus?: string;
  subscriptionStartedAt?: string | null;
  subscriptionExpiresAt?: string | null;

  // Status
  isApproved: boolean;
  approvedAt?: string;

  createdAt: string;
  updatedAt: string;
}

export type AuthUser = JobSeeker | ClientCompany;

export function isJobSeekerUser(user: AuthUser | null | undefined): user is JobSeeker {
  return Boolean(user && user.type === 'jobseeker');
}

export function isClientCompanyUser(user: AuthUser | null | undefined): user is ClientCompany {
  return Boolean(user && user.type === 'client');
}

export type AvailabilityStatus = 'available' | 'limited' | 'unavailable';

// ============================================
// Job Types
// ============================================

export type JobRole =
  | 'bartender'
  | 'server'
  | 'chef'
  | 'sous_chef'
  | 'kitchen_porter'
  | 'event_manager'
  | 'event_coordinator'
  | 'front_of_house'
  | 'back_of_house'
  | 'runner'
  | 'barista'
  | 'sommelier'
  | 'mixologist'
  | 'catering_assistant'
  | 'other';

export type JobStatus = 'draft' | 'published' | 'closed' | 'cancelled' | 'filled';

export interface Job {
  id: string;
  clientCompanyId: string;
  clientCompany?: ClientCompany;

  // Basic info
  title: string;
  role: JobRole;
  /** The role as the office named it ("Bar staff"); role is the coarse code for filters. */
  roleName?: string;
  description: string;
  requirements?: string;

  // Location. The backend has one location and an optional venue; venue falls
  // back to the location, and address and city both hold the location.
  venue: string;
  address: string;
  city: string;
  postcode?: string;

  // Schedule
  date: string;
  startTime: string;
  endTime: string;
  breakDuration?: number; // minutes

  // Compensation
  hourlyRate: number;
  payType?: 'HOURLY' | 'DAILY' | 'FIXED';
  totalHours?: number;
  estimatedPay?: number;

  // Requirements
  uniformRequired?: boolean;
  uniformDetails?: string;
  dbsRequired: boolean;
  experienceRequired?: number; // years

  // Capacity
  positions?: number;
  positionsAvailable?: number;
  positionsFilled?: number;
  applicationCount?: number;

  // Status
  status?: JobStatus | string;

  // Timestamps
  createdAt: string;
  updatedAt: string;
  applicationDeadline?: string;
}

export interface JobFilters {
  role?: JobRole;
  city?: string;
  dateFrom?: string;
  dateTo?: string;
  minHourlyRate?: number;
  maxHourlyRate?: number;
  search?: string;
}

// ============================================
// Application Types
// ============================================

export type ApplicationStatus =
  | 'pending'
  | 'reviewing'
  | 'shortlisted'
  | 'hired'
  | 'rejected'
  | 'withdrawn';

export interface Application {
  id: string;
  jobId: string;
  job?: Job;
  userId: string;
  user?: JobSeeker;
  jobSeeker?: JobSeeker;

  status: ApplicationStatus;
  coverNote?: string;

  // Status history
  receivedAt?: string;
  reviewedAt?: string;
  shortlistedAt?: string;
  decidedAt?: string;

  // Feedback
  rejectionReason?: string;
  clientNotes?: string;

  createdAt: string;
  updatedAt: string;
}

// ============================================
// Marketplace + Booking Types
// ============================================

export type StaffTier = 'STANDARD' | 'ELITE';
export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW';

export interface MarketplaceStaff {
  id: string;
  name: string;
  tier: StaffTier;
  bookingLane?: MarketplaceAccessLane | null;
  bio: string | null;
  avatar: string | null;
  rating: number | null;
  reviewCount: number;
  highlights: string | null;
  hourlyRate: number | null;
  isBookable: boolean;
}

export interface Booking {
  id: string;
  status: BookingStatus;
  eventName: string | null;
  eventDate: string;
  location: string;
  venue: string | null;
  shiftStart: string;
  shiftEnd: string;
  hourlyRate: number;
  totalEstimated: number | null;
  createdAt: string;
  confirmedAt: string | null;
  staff: {
    id: string;
    name: string;
    tier: StaffTier;
    avatar: string | null;
    rating: number | null;
  };
}

export interface BookingDetail extends Booking {
  eventEndDate: string | null;
  hoursEstimated: number | null;
  clientNotes: string | null;
  rejectionReason: string | null;
  completedAt: string | null;
  /** Recorded by the worker in the app; not rounded to the four-hour minimum. */
  checkedInAt: string | null;
  checkedOutAt: string | null;
  hoursWorked: number | null;
  staff: {
    id: string;
    name: string;
    tier: StaffTier;
    avatar: string | null;
    rating: number | null;
    bio: string | null;
    highlights: string | null;
  };
}

// Worker-facing assignment data. Unlike client bookings this intentionally
// contains only the worker's own pay and the assignment contact details.
export interface Shift {
  id: string;
  status: BookingStatus;
  eventName: string | null;
  eventDate: string;
  eventEndDate: string | null;
  location: string;
  venue: string | null;
  shiftStart: string;
  shiftEnd: string;
  hoursEstimated: number | null;
  staffPayRate: number | null;
  expectedPay: number | null;
  /** Night hours (after midnight; from 22:00 on New Year's Eve), the extra percentage, and that extra pay (included in expectedPay). */
  nightHours?: number;
  nightPct?: number;
  nightPay?: number;
  clientNotes: string | null;
  rejectionReason: string | null;
  confirmedAt: string | null;
  completedAt: string | null;
  /// Attendance. hoursWorked is computed by the server at check-out and is what
  /// the timesheet reads, so the app never calculates it locally.
  checkedInAt: string | null;
  checkedOutAt: string | null;
  hoursWorked: number | null;
  workerShiftNotes: string | null;
  createdAt: string;
  updatedAt: string;
  client: {
    id: string;
    companyName: string;
    contactName: string;
  };
  role?: string | null;
  /// Set when the office offered this shift through VERGO Ops.
  ops?: ShiftOpsDetails | null;
}

export interface RunningOrderItem {
  id: string;
  time: string | null;
  title: string;
  assignee: string | null;
  notes: string | null;
}

export interface ShiftOpsDetails {
  reference: string;
  eventType: string | null;
  address: string | null;
  bookingStatus: string;
  onSiteContact: { name: string | null; phone: string | null } | null;
  vergoLead: string | null;
  breakMins: number | null;
  dressCode: string | null;
  equipment: string | null;
  duties: string | null;
  healthSafetyRisks: string | null;
  riskControls: string | null;
  breakInfo: string | null;
  requiredExperience: string | null;
  travelContribution: number | null;
  /// Detail screen only.
  runningOrder?: RunningOrderItem[];
  confirmationDocumentId?: string | null;
}

// ============================================
// Worker documents (VERGO Ops)
// ============================================

// Staff training (apps/api src/config/training.ts, routes/training.ts)
export type TrainingStatus = 'passed' | 'outdated' | 'failed' | 'new';

export interface TrainingCourseSummary {
  key: string;
  title: string;
  summary: string;
  minutes: number;
  forWho: string;
  startHere: boolean;
  version: number;
  lessons: number;
  questions: number;
  status: TrainingStatus;
  passedAt: string | null;
  passedScore: number | null;
  attempts: number;
  lastScore: number | null;
}

export interface TrainingSummary {
  courses: TrainingCourseSummary[];
  passed: number;
  total: number;
  next: string | null;
  passMark: number;
}

export interface TrainingLesson {
  title: string;
  body: string[];
  points?: string[];
}

export interface TrainingCourseDetail {
  course: {
    key: string;
    title: string;
    summary: string;
    minutes: number;
    forWho: string;
    passMark: number;
    lessons: TrainingLesson[];
    quiz: Array<{ id: string; q: string; options: string[] }>;
  };
  state: { status: TrainingStatus; passedAt: string | null; passedScore: number | null; attempts: number };
  review: Array<{ id: string; answer: number; why: string }> | null;
}

export interface TrainingAttemptResult {
  correct: number;
  total: number;
  score: number;
  passed: boolean;
  passMark: number;
  results: Array<{ id: string; correct: boolean; answer?: number; why?: string }>;
}

export interface TrainingCertificate {
  name: string;
  course: string;
  passedAt: string;
  score: number;
  reference: string;
  current: boolean;
}

export interface WorkerDocumentsSummary {
  kid: { id: string; version: number; issuedAt: string; acknowledgedAt: string | null } | null;
  agreement: {
    id: string;
    version: number;
    issuedAt: string;
    acceptedAt: string | null;
    acceptedName: string | null;
    /// The version this one replaces once agreed, if one was agreed before.
    replacesVersion: number | null;
  } | null;
  confirmations: { id: string; issuedAt: string; date: string | null; start: string | null; role: string | null; venue: string | null }[];
  toDo: number;
  /** optOut: the separate, optional 48-hour opt-out tick (servers before December 2026 leave it out). */
  statements: { kidAcknowledgement: string; agreement: string; optOut?: string };
  /** The name the typed signature must match. */
  fullName?: string | null;
}

export type WorkerDocumentType = 'KEY_INFORMATION_DOCUMENT' | 'ZERO_HOURS_AGREEMENT' | 'ASSIGNMENT_CONFIRMATION';

export interface WorkerDocumentDetail {
  id: string;
  type: WorkerDocumentType;
  title: string;
  version: number;
  status: 'ISSUED' | 'ACCEPTED' | 'SUPERSEDED';
  issuedAt: string;
  acknowledgedAt: string | null;
  acceptedAt: string | null;
  acceptedName: string | null;
  /// Plain text: "# " and "## " headings, "- " list items, **bold**, blank lines between paragraphs.
  body: string;
  /** Agreements: the 48-hour opt-out chosen when signing; null before. */
  workingTimeOptOut?: boolean | null;
  /** Agreements, once signed: who signed, when, where from. */
  signingRecord?: { label: string; value: string }[];
}

// ============================================
// API Types
// ============================================

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
}

export interface LoginRequest {
  email: string;
  password: string;
  userType: UserType;
}

export interface LoginResponse {
  token: string;
  refreshToken: string;
  user: JobSeeker | ClientCompany;
  userType: UserType;
}

export interface RegisterJobSeekerRequest {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone?: string;
}

export interface RegisterClientRequest {
  email: string;
  password: string;
  companyName: string;
  contactFirstName: string;
  contactLastName: string;
  phone?: string;
}

// ============================================
// Navigation Types
// ============================================

export type RootStackParamList = {
  // Auth
  Welcome: undefined;
  Login: { userType: UserType };
  Register: { userType: UserType };
  ForgotPassword: { userType?: UserType } | undefined;

  // Job Seeker
  JobSeekerTabs: NavigatorScreenParams<JobSeekerTabParamList> | undefined;
  JobDetail: { jobId: string };
  SavedJobs: undefined;
  ApplyToJob: { jobId: string; job: Job };
  ApplicationDetail: { applicationId: string };
  ShiftDetail: { shiftId: string };
  EditProfile: undefined;
  MyDocuments: undefined;
  WorkerDocument: { documentId: string };
  Training: undefined;
  TrainingCourse: { courseKey: string };

  // Client
  ClientTabs: NavigatorScreenParams<ClientTabParamList> | undefined;
  CreateQuote: undefined;
  MyQuotes: undefined;
  EditClientProfile: undefined;

  BookingDetail: { bookingId: string };
};

export type JobSeekerTabParamList = {
  Jobs: undefined;
  Shifts: undefined;
  Applications: undefined;
  Profile: undefined;
};

export type ClientTabParamList = {
  Dashboard: undefined;
  Bookings: undefined;
  Profile: undefined;
};

// ============================================
// Notification Types
// ============================================

export type NotificationType =
  | 'new_job'
  | 'application_update'
  | 'job_reminder'
  | 'new_applicant'
  | 'job_filled'
  | 'shift_request'
  | 'shift_confirmed'
  | 'documents';

export interface PushNotification {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  read: boolean;
  createdAt: string;
}
