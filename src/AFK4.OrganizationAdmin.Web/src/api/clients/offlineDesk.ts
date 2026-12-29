import { PlatformApiClient } from '../../platformApi';
import type {
  BranchOfflineLeaseKeyDto,
  DismissOfflineRecordRequest,
  OfflineJournalUploadRequest,
  OfflineJournalUploadResponse,
  OfflineJournalRecordResultDto,
  OfflineRejectedRecordDto,
  RegisterOfflineLeaseKeyRequest
} from '@afk4/contracts';

// Офлайн у стойки (docs/roadmap/offline-front-desk.md): ключ этого ПК на сервере и досылка журнала кассы.
export function createOfflineDeskClient(api: PlatformApiClient) {
  return {
    registerKey(branchId: string, request: RegisterOfflineLeaseKeyRequest): Promise<BranchOfflineLeaseKeyDto> {
      return api.post<BranchOfflineLeaseKeyDto, RegisterOfflineLeaseKeyRequest>(`branches/${branchId}/offline-lease-keys`, request);
    },
    /** Ключи стоек филиала: действующие и отозванные. Право: управление настройками филиала. */
    listKeys(branchId: string): Promise<BranchOfflineLeaseKeyDto[]> {
      return api.get<BranchOfflineLeaseKeyDto[]>(`branches/${branchId}/offline-lease-keys`);
    },
    /** Отозвать ключ: агенты филиала перестают ему верить с ближайшим сердцебиением. */
    revokeKey(branchId: string, keyId: string): Promise<void> {
      return api.delete<void>(`branches/${branchId}/offline-lease-keys/${encodeURIComponent(keyId)}`);
    },
    listRejected(branchId: string): Promise<OfflineRejectedRecordDto[]> {
      return api.get<OfflineRejectedRecordDto[]>(`branches/${branchId}/offline-journal/rejected`);
    },
    carryIntoOpenShift(branchId: string, recordId: string): Promise<OfflineJournalRecordResultDto> {
      return api.post<OfflineJournalRecordResultDto>(`branches/${branchId}/offline-journal/${encodeURIComponent(recordId)}/apply`);
    },
    dismissRejected(branchId: string, recordId: string, reason: string): Promise<void> {
      return api.post<void, DismissOfflineRecordRequest>(`branches/${branchId}/offline-journal/${encodeURIComponent(recordId)}/dismiss`, { reason });
    },
    uploadJournal(branchId: string, request: OfflineJournalUploadRequest): Promise<OfflineJournalUploadResponse> {
      return api.post<OfflineJournalUploadResponse, OfflineJournalUploadRequest>(`branches/${branchId}/offline-journal`, request);
    }
  };
}
