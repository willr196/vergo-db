/**
 * VERGO API
 * Central export for all API services
 */

export {
  default as apiClient,
  setAuthTokens,
  clearAuthTokens,
  getAccessToken,
  registerAuthFailureHandler,
  STORAGE_KEYS,
} from './client';
export type { ApiError, AuthFailureInfo } from './client';

export { authApi } from './auth';
export { jobsApi } from './jobs';
export { applicationsApi } from './applications';
export { shiftsApi } from './shifts';
export { documentsApi } from './documents';
export { trainingApi } from './training';
export type { ShiftListResponse } from './shifts';

// NEW: Client API for quotes-based dashboard
export {
  clientApi,
  QUOTE_STATUS_CONFIG,
  getQuoteStatusConfig,
} from './clientApi';

export type {
  ClientStats,
  QuoteRequest,
  QuoteStatus,
  CreateQuoteRequest,
  PaginatedQuotesResponse,
} from './clientApi';

// NEW: Marketplace + booking APIs for Phase 5
export {
  marketplaceApi,
} from './marketplace';

export type {
  BrowseStaffParams,
  BrowseStaffResponse,
  PricingPayload,
  CreateBookingPayload,
  BookingListParams,
  BookingListResponse,
} from './marketplace';
