import { useLoadable } from '@afk4/ui/react';

export interface BranchDirectoryEntry {
  name: string;
}

/**
 * Дозагружает имена филиалов параллельно по списку id (название каждого филиала — отдельный запрос,
 * общего batch-эндпоинта нет). `getProfile` внедряется снаружи, чтобы хук не был завязан на
 * конкретный API-клиент и легко тестировался без сети. Сбой отдельного запроса не валит весь
 * справочник — фолбэк для такой записи = сам branchId (лучше показать id, чем спрятать филиал).
 */
export function useBranchDirectory(
  getProfile: (branchId: string, signal: AbortSignal) => Promise<BranchDirectoryEntry>,
  branchIds: readonly string[]
): Record<string, BranchDirectoryEntry> {
  // Пока приходят имена новой пачки филиалов, остаётся прежний справочник.
  const loaded = useLoadable(
    async (signal) => {
      const entries = await Promise.all(
        branchIds.map(async (branchId) => {
          try {
            const profile = await getProfile(branchId, signal);
            return [branchId, { name: profile.name }] as const;
          } catch {
            return [branchId, { name: branchId }] as const;
          }
        })
      );
      return Object.fromEntries(entries) as Record<string, BranchDirectoryEntry>;
    },
    [branchIds.join(','), getProfile],
    { keepOnDepsChange: true }
  );
  return loaded.status === 'ready' ? loaded.data : NO_DIRECTORY;
}

const NO_DIRECTORY: Record<string, BranchDirectoryEntry> = {};
