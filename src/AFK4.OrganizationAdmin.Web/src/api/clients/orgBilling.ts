import { PlatformApiClient } from '../../platformApi';
import type { Guid } from '../types';
import type {
  AdComplaintReasonName,
  ClubAdsDto,
  ReportClubAdRequest,
  ClubPlanDevicesDto,
  ClubPlanDto,
  SetClubPlanDevicesRequest,
  InvoiceDto,
  OrganizationBillingStatusDto, OrganizationClubStatusDto,
  OrganizationSubscriptionDto,
} from '@afk4/contracts';
export type {
  ClubPlanDto,
  InvoiceDto,
  OrganizationBillingStatusDto,
  OrganizationSubscriptionDto,
} from '@afk4/contracts';

// «Сеть → Подписка»: подписка и счета — чтение; тариф клуба — словами и с тем, что клуб делает сам
// (пробный период, тариф за ПК, обещанный платёж; спека тарифов клуба, §6).
export function createOrgBillingClient(api: PlatformApiClient) {
  return {
    getSubscription(_organizationId: Guid): Promise<OrganizationSubscriptionDto> {
      return api.get<OrganizationSubscriptionDto>('subscription');
    },
    listInvoices(_organizationId: Guid): Promise<InvoiceDto[]> {
      return api.get<InvoiceDto[]>('invoices');
    },
    getBillingStatus(_organizationId: Guid): Promise<OrganizationBillingStatusDto> {
      return api.get<OrganizationBillingStatusDto>('billing/status');
    },
    getClubStatus(): Promise<OrganizationClubStatusDto> {
      return api.get<OrganizationClubStatusDto>('club-status');
    },
    getPlan(): Promise<ClubPlanDto> {
      return api.get<ClubPlanDto>('plan');
    },
    startTrial(): Promise<ClubPlanDto> {
      return api.post<ClubPlanDto, Record<string, never>>('plan/trial', {});
    },
    switchToPerPc(): Promise<ClubPlanDto> {
      return api.post<ClubPlanDto, Record<string, never>>('plan/per-pc', {});
    },
    promisePayment(): Promise<ClubPlanDto> {
      return api.post<ClubPlanDto, Record<string, never>>('plan/promised-payment', {});
    },
    getDevices(): Promise<ClubPlanDevicesDto> {
      return api.get<ClubPlanDevicesDto>('plan/devices');
    },
    setDevices(deviceIds: string[]): Promise<ClubPlanDevicesDto> {
      return api.put<ClubPlanDevicesDto, SetClubPlanDevicesRequest>('plan/devices', { deviceIds });
    },
    // «Сеть → Реклама»: что из рекламы платформы идёт и шло на ПК клуба (клуб — тоже распространитель).
    listPlatformAds(): Promise<ClubAdsDto> {
      return api.get<ClubAdsDto>('platform-ads');
    },
    // «Пожаловаться»: снять рекламу клуб не может — сообщает платформе. Ответ — свежий список.
    reportPlatformAd(creativeId: string, reason: AdComplaintReasonName, comment: string | null): Promise<ClubAdsDto> {
      return api.post<ClubAdsDto, ReportClubAdRequest>(`platform-ads/${creativeId}/complaints`, { reason, comment });
    }
  };
}
