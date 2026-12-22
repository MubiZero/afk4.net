import { useCallback, useEffect, useRef, useState } from 'react';
import type { useI18n } from '@afk4/i18n';
import { isServerUnreachable, projectOperatorError } from './apiErrors';
import { loadFloorMapCache } from './floorMapCache';
import type { OpenShiftRequest } from './api/clients/shifts';
import { createAuthenticatedOperatorClients } from './operatorHelpers';
import { retryKeys } from './unsettledKeys';
import { hasPermission, permissionNames } from './operatorPermissions';
import type { AuthStatus, OperatorBackendContext } from './operatorTypes';

type Translate = ReturnType<typeof useI18n>['t'];

export type PostAuthShiftGateStatus =
  | 'not-required'
  | 'checking'
  | 'required'
  | 'opening'
  | 'failed'
  | 'ready';

export interface PostAuthShiftClient {
  getCurrentShift(branchId: string): Promise<unknown | null>;
  openShift(branchId: string, request: OpenShiftRequest): Promise<unknown>;
}

export interface PostAuthShiftGateController {
  status: PostAuthShiftGateStatus;
  error: string | null;
  failureKind: 'check' | 'open' | null;
  retry(): void;
  /** Ключ даёт общий retryKeys по самой просьбе: повтор после обрыва уйдёт с тем же ключом. */
  openShift(request: Omit<OpenShiftRequest, 'idempotencyKey'>): Promise<void>;
  /** Владелец и управляющий не работают за стойкой: им можно смотреть цифры и настраивать клуб
   *  без открытой смены. Деньги и посадка гостей без смены всё равно не пройдут на сервере. */
  canBrowseWithoutShift: boolean;
  browseWithoutShift(): void;
}

interface GateSnapshot {
  key: string | null;
  status: PostAuthShiftGateStatus;
  error: string | null;
  failureKind: 'check' | 'open' | null;
}

function resolveClient(
  backend: OperatorBackendContext,
  injected: PostAuthShiftClient | undefined
): PostAuthShiftClient {
  return injected ?? createAuthenticatedOperatorClients(backend.config, backend.session).shifts;
}

export function usePostAuthShiftGate({
  authStatus,
  backend,
  t,
  client
}: {
  authStatus: AuthStatus;
  backend: OperatorBackendContext | null;
  t: Translate;
  client?: PostAuthShiftClient;
}): PostAuthShiftGateController {
  const eligible = authStatus === 'signed-in'
    && backend !== null
    && hasPermission(backend.session, permissionNames.openShift);
  const gateKey = eligible
    ? `${backend.session.staffUserId}:${backend.branchId}`
    : null;
  const canBrowseWithoutShift = eligible && hasPermission(backend.session, permissionNames.manageBranchSettings);
  const [browsingKey, setBrowsingKey] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [snapshot, setSnapshot] = useState<GateSnapshot>({
    key: null,
    status: 'not-required',
    error: null,
    failureKind: null
  });
  const generationRef = useRef(0);

  useEffect(() => {
    const generation = ++generationRef.current;
    if (gateKey === null || backend === null) {
      setSnapshot({ key: null, status: 'not-required', error: null, failureKind: null });
      return undefined;
    }

    let disposed = false;
    setSnapshot({ key: gateKey, status: 'checking', error: null, failureKind: null });
    const shifts = resolveClient(backend, client);
    void shifts.getCurrentShift(backend.branchId)
      .then((shift) => {
        if (disposed || generationRef.current !== generation) return;
        setSnapshot({
          key: gateKey,
          status: shift === null ? 'required' : 'ready',
          error: null,
          failureKind: null
        });
      })
      .catch((error) => {
        if (disposed || generationRef.current !== generation) return;
        // Без связи смену не проверить, а снимок зала есть: пускаем в офлайн-режим. Деньги без
        // связи берёт только касса у стойки, и смену она знает по своему кэшу.
        if (isServerUnreachable(error) && loadFloorMapCache(backend.branchId) !== null) {
          setSnapshot({ key: gateKey, status: 'ready', error: null, failureKind: null });
          return;
        }
        setSnapshot({
          key: gateKey,
          status: 'failed',
          error: projectOperatorError(error, t).detail,
          failureKind: 'check'
        });
      });

    return () => {
      disposed = true;
    };
  }, [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, client, gateKey, retryNonce, t]);

  const retry = useCallback(() => {
    setRetryNonce((value) => value + 1);
  }, []);

  const openShift = useCallback(async (request: Omit<OpenShiftRequest, 'idempotencyKey'>) => {
    if (gateKey === null || backend === null) return;

    const generation = ++generationRef.current;
    const shifts = resolveClient(backend, client);
    setSnapshot({ key: gateKey, status: 'opening', error: null, failureKind: null });

    try {
      const branchId = backend.branchId;
      await retryKeys.send('shift-open', [branchId, request], (idempotencyKey) =>
        shifts.openShift(branchId, { ...request, idempotencyKey }));
      if (generationRef.current !== generation) return;
      setSnapshot({ key: gateKey, status: 'ready', error: null, failureKind: null });
    } catch (error) {
      try {
        const concurrentShift = await shifts.getCurrentShift(backend.branchId);
        if (generationRef.current !== generation) return;
        if (concurrentShift !== null) {
          setSnapshot({ key: gateKey, status: 'ready', error: null, failureKind: null });
          return;
        }
      } catch {
        // Preserve the actionable open error when the reconciliation read also fails.
      }

      if (generationRef.current !== generation) return;
      setSnapshot({
        key: gateKey,
        status: 'failed',
        error: projectOperatorError(error, t).detail,
        failureKind: 'open'
      });
    }
  }, [backend?.branchId, backend?.config.platformBaseUrl, backend?.session.accessToken, client, gateKey, t]);

  const browseWithoutShift = useCallback(() => {
    if (canBrowseWithoutShift && gateKey !== null) setBrowsingKey(gateKey);
  }, [canBrowseWithoutShift, gateKey]);

  const keyMatches = gateKey !== null && snapshot.key === gateKey;
  const browsing = gateKey !== null && browsingKey === gateKey;
  return {
    status: gateKey === null
      ? 'not-required'
      : browsing
        ? 'ready'
        : keyMatches
          ? snapshot.status
          : 'checking',
    error: keyMatches && !browsing ? snapshot.error : null,
    failureKind: keyMatches && !browsing ? snapshot.failureKind : null,
    retry,
    openShift,
    canBrowseWithoutShift,
    browseWithoutShift
  };
}
