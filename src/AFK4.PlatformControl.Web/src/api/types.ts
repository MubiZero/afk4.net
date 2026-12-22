// A browser-fetch-shaped injectable. We deliberately avoid `typeof fetch` here because
// @types/bun (pulled in for bun:test) redefines the global `fetch` type with a required
// `preconnect` member that mock implementations don't carry. The api clients only ever
// call this as a function, so this narrower contract is the correct one.
import type { AcceptPlatformAdminInvitationRequest, PlatformAdminSignInResponse } from '@afk4/contracts';
export type {
  AdCampaignComplianceDto,
  AdCampaignDto,
  AdCampaignStateName,
  AdComplaintDto,
  AdComplaintReasonName,
  AdCategoryName,
  AdCreativeDto,
  AdImpressionRowDto,
  AdModerationName,
  AdvertiserDto,
  BillingTermsDto,
  CatalogGameDto,
  CreateBranchRequest,
  CreateOrganizationRequest,
  CreateOrganizationResponse,
  CreatePlanRequest,
  CreatePlatformUpdatePackageRequest,
  CreatePlatformUpdateRolloutRequest,
  ModerateAdCreativeRequest,
  PlatformAdminListItem,
  PlatformAdminSignInChallengeResponse,
  PlatformAdminSignInResponse,
  PlatformMediaPurposeName,
  PlatformMediaUploadedDto,
  UpdateBillingTermsRequest,
  UpdatePlanRequest,
  UpdateSubscriptionRequest,
  UpsertAdCampaignRequest,
  UpsertAdCreativeRequest,
  UpsertAdvertiserRequest,
  UpsertCatalogGameRequest,
} from '@afk4/contracts';

export type { FetchLike } from '@afk4/http';

// Те же формы, что у сервера: их ведёт @afk4/contracts, своих копий здесь нет.
export type {
  OrganizationSummaryDto as OrganizationSummary,
  OrganizationBranchDto as OrganizationBranch,
  OrganizationLimitsDto as OrganizationLimits,
  OrganizationDetailDto as OrganizationDetail,
  OrganizationReferralDto as OrganizationReferral,
  ReferredOrganizationDto as ReferredOrganization,
  OrganizationFeatureStateDto as OrganizationFeatureState,
  PlanLimitExceededDto as PlanLimitExceeded,
  OrganizationOwnerInviteDto as OrganizationOwnerInvite,
  OrganizationOwnerInviteSummaryDto as OrganizationOwnerInviteSummary,
  OrganizationSupportNoteDto as OrganizationSupportNote,
  PlatformSupportAccessGrantDto as SupportAccessGrant,
  PlatformSupportAccessGrantListItem as SupportAccessGrantListItem,
  PlatformSupportAccessGrantIssue as SupportAccessGrantIssue,
  PlatformUpdatePackageDto as PlatformUpdatePackage,
  PlatformUpdateRolloutDto as PlatformUpdateRollout,
  PlatformUpdateRolloutProgressDto as PlatformUpdateRolloutProgress,
  OrganizationHealthErrorDto as OrganizationHealthError,
  OrganizationHealthDto as OrganizationHealth,
  AuditRecordDto as AuditRecord,
  AuditSearchResultDto as AuditSearchResult,
  SubscriptionPlanDto as SubscriptionPlan,
  OrganizationSubscriptionDto as OrganizationSubscription,
  InvoiceDto as Invoice,
  SubscriptionListItemDto as SubscriptionListItem,
  InvoiceListItemDto as InvoiceListItem,
  DebtRowDto as DebtRow,
  AnalyticsMonthDto as AnalyticsMonth,
  PlatformAnalyticsOverviewDto as AnalyticsOverview,
  MoneyDto as Money,
  BranchDynamicsDayDto as BranchDynamicsDay,
  BranchDynamicsDto as BranchDynamics,
  PlatformRoleDto as PlatformRole,
  OrganizationOffboardingDto as OrganizationOffboarding,
  PurgeOrganizationResultDto as PurgeOrganizationResult,
  NetworkPersonDto as NetworkPerson,
  PlatformAnnouncementDto as PlatformAnnouncement,
  PlatformAdminInvitationDto as PlatformAdminInvitation,
  CreatePlatformAdminInvitationResponse as CreateInvitationResponse,
  PulseAlertDto as PulseAlert,
  PulseClubDto as PulseClub,
  PulseOrganizationDto as PulseOrganization,
  PlatformPulseDto as PlatformPulse,
  JobHealthDto as JobHealth,
  QueueHealthDto as QueueHealth,
  IncidentDto as Incident,
  SendTestEmailResultDto as TestEmailResult,
  QueueFailureDto as QueueFailure,
  PlatformHealthOverviewDto as HealthOverview
} from '@afk4/contracts';

export interface TwoFactorSetupResponse {
  secret: string;
  otpAuthUri: string;
}

export interface TwoFactorSetupConfirmResponse {
  session: PlatformAdminSignInResponse;
  // Shown to the admin exactly once — the server never returns them again after this response.
  recoveryCodes: string[];
}

// Приглашения владельца клуба и сотрудника платформы принимаются телами одной формы
// (AcceptOrganizationOwnerInviteRequest совпадает с ним по полям).
export type AccountActivationRequest = AcceptPlatformAdminInvitationRequest;

