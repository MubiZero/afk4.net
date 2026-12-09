import { createReportsClient } from '../api/clients/reports';
import { createShiftClient } from '../api/clients/shifts';
import { createFloorMapClient } from '../api/clients/floorMap';
import { authenticatedPlatformApi } from '../operatorHelpers';
import type { OperatorBackendContext } from '../operatorTypes';

function organizationApi(backend: OperatorBackendContext, signal?: AbortSignal) {
  return authenticatedPlatformApi(backend.config.platformBaseUrl, backend.session, signal)
    .forOrganization(backend.session.organizationId);
}

export function createReportClients(backend: OperatorBackendContext, signal?: AbortSignal) {
  return createReportsClient(organizationApi(backend, signal));
}

/**
 * Подробные отчёты живут не в «витринных» эндпоинтах рабочего места, а в общих: время игры и
 * действия сотрудников отдаёт клиент смен. План зала рядом — чтобы у места в отчёте было имя,
 * а не идентификатор.
 */
export function createDetailReportClients(backend: OperatorBackendContext, signal?: AbortSignal) {
  const api = organizationApi(backend, signal);
  return { shifts: createShiftClient(api), floorMap: createFloorMapClient(api) };
}
