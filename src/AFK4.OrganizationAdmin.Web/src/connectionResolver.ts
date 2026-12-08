
import { request, type FetchLike } from '@afk4/http';
import type {
  ResolveOperatorConnectionRequest,
  ResolveOperatorConnectionResponse,
} from '@afk4/contracts';
export type {
  ResolveOperatorConnectionRequest,
  ResolveOperatorConnectionResponse,
} from '@afk4/contracts';

export const OperatorOrganizationStatus = {
  Active: 'active',
  Suspended: 'suspended',
  DeletionPending: 'deletion_pending'
} as const;

export interface ConnectionResolverOptions {
  baseUrl: string;
  fetchImpl?: FetchLike;
}

export class ConnectionResolver {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike | undefined;

  public constructor(options: ConnectionResolverOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/u, '');
    this.fetchImpl = options.fetchImpl;
  }

  public async resolveBySlugPair(
    organizationSlug: string,
    branchSlug: string
  ): Promise<ResolveOperatorConnectionResponse> {
    return this.dispatch({ organizationSlug, branchSlug, setupCode: null });
  }

  public async resolveBySetupCode(
    setupCode: string
  ): Promise<ResolveOperatorConnectionResponse> {
    return this.dispatch({ organizationSlug: null, branchSlug: null, setupCode });
  }

  // Отказ приходит ApiError: `code` называет причину на языке того, кто читает экран подключения,
  // английская фраза из `message` остаётся для журналов. Подвисшая сеть кончается тем же
  // статусом 0, что и её отсутствие, а не вечным «Ищем…».
  private dispatch(body: ResolveOperatorConnectionRequest): Promise<ResolveOperatorConnectionResponse> {
    return request<ResolveOperatorConnectionResponse>({
      url: `${this.baseUrl}/api/operator-connections/resolve`,
      method: 'POST',
      body,
      fetchImpl: this.fetchImpl,
      fallbackMessage: 'Failed to resolve operator connection.'
    });
  }
}

const STORAGE_KEY = 'afk4.organization-admin.connection';

export interface ResolvedOperatorConnection {
  organizationId: string;
  organizationSlug: string;
  organizationName: string;
  branchId: string;
  branchSlug: string;
  branchName: string;
  branchCity: string;
  storedAtUtc: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): StorageLike | null {
  if (typeof globalThis === 'undefined') {
    return null;
  }
  const candidate = (globalThis as { localStorage?: StorageLike }).localStorage;
  return candidate ?? null;
}

export function readStoredConnection(storage: StorageLike | null = defaultStorage()): ResolvedOperatorConnection | null {
  if (storage === null) {
    return null;
  }
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null || raw === '') {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as ResolvedOperatorConnection;
    if (typeof parsed.organizationId !== 'string' || parsed.organizationId.length === 0) {
      return null;
    }
    if (typeof parsed.branchId !== 'string' || parsed.branchId.length === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeStoredConnection(
  connection: ResolveOperatorConnectionResponse,
  storage: StorageLike | null = defaultStorage(),
  now: Date = new Date()
): ResolvedOperatorConnection {
  const stored: ResolvedOperatorConnection = {
    organizationId: connection.organizationId,
    organizationSlug: connection.organizationSlug,
    organizationName: connection.organizationName,
    branchId: connection.branchId,
    branchSlug: connection.branchSlug,
    branchName: connection.branchName,
    branchCity: connection.branchCity,
    storedAtUtc: now.toISOString()
  };
  storage?.setItem(STORAGE_KEY, JSON.stringify(stored));
  return stored;
}

export function clearStoredConnection(storage: StorageLike | null = defaultStorage()): void {
  storage?.removeItem(STORAGE_KEY);
}

export interface OperatorConnectionStorage {
  loadSync(): ResolvedOperatorConnection | null;
  load(): Promise<ResolvedOperatorConnection | null>;
  save(connection: ResolveOperatorConnectionResponse, now?: Date): Promise<ResolvedOperatorConnection>;
  clear(): Promise<void>;
}

export class LocalStorageOperatorConnectionStorage implements OperatorConnectionStorage {
  private readonly storage: StorageLike | null;

  public constructor(storage: StorageLike | null = defaultStorage()) {
    this.storage = storage;
  }

  public loadSync(): ResolvedOperatorConnection | null {
    return readStoredConnection(this.storage);
  }

  public load(): Promise<ResolvedOperatorConnection | null> {
    return Promise.resolve(readStoredConnection(this.storage));
  }

  public save(
    connection: ResolveOperatorConnectionResponse,
    now: Date = new Date()
  ): Promise<ResolvedOperatorConnection> {
    return Promise.resolve(writeStoredConnection(connection, this.storage, now));
  }

  public clear(): Promise<void> {
    clearStoredConnection(this.storage);
    return Promise.resolve();
  }
}

export interface BridgeRequestSender {
  <T>(type: string, payload?: unknown): Promise<T>;
}

interface BridgeStoredConnectionPayload {
  organizationId: string;
  organizationSlug: string;
  organizationName: string;
  branchId: string;
  branchSlug: string;
  branchName: string;
  branchCity: string;
  storedAtUtc: string;
}

export class BridgeOperatorConnectionStorage implements OperatorConnectionStorage {
  private readonly sender: BridgeRequestSender;

  public constructor(sender: BridgeRequestSender) {
    this.sender = sender;
  }

  public loadSync(): ResolvedOperatorConnection | null {
    return null;
  }

  public async load(): Promise<ResolvedOperatorConnection | null> {
    const payload = await this.sender<BridgeStoredConnectionPayload | null>('connection:loadConnection');
    return normalizeStoredConnection(payload);
  }

  public async save(
    connection: ResolveOperatorConnectionResponse,
    now: Date = new Date()
  ): Promise<ResolvedOperatorConnection> {
    const request: BridgeStoredConnectionPayload = {
      organizationId: connection.organizationId,
      organizationSlug: connection.organizationSlug,
      organizationName: connection.organizationName,
      branchId: connection.branchId,
      branchSlug: connection.branchSlug,
      branchName: connection.branchName,
      branchCity: connection.branchCity,
      storedAtUtc: now.toISOString()
    };

    const response = await this.sender<BridgeStoredConnectionPayload>('connection:saveConnection', request);
    return normalizeStoredConnection(response) ?? {
      organizationId: request.organizationId,
      organizationSlug: request.organizationSlug,
      organizationName: request.organizationName,
      branchId: request.branchId,
      branchSlug: request.branchSlug,
      branchName: request.branchName,
      branchCity: request.branchCity,
      storedAtUtc: request.storedAtUtc
    };
  }

  public async clear(): Promise<void> {
    await this.sender('connection:clearConnection');
  }
}

function normalizeStoredConnection(payload: BridgeStoredConnectionPayload | null | undefined): ResolvedOperatorConnection | null {
  if (payload === null || payload === undefined) {
    return null;
  }
  if (typeof payload.organizationId !== 'string' || payload.organizationId.length === 0) {
    return null;
  }
  if (typeof payload.branchId !== 'string' || payload.branchId.length === 0) {
    return null;
  }
  return {
    organizationId: payload.organizationId,
    organizationSlug: payload.organizationSlug,
    organizationName: payload.organizationName,
    branchId: payload.branchId,
    branchSlug: payload.branchSlug,
    branchName: payload.branchName,
    branchCity: payload.branchCity,
    storedAtUtc: payload.storedAtUtc
  };
}
