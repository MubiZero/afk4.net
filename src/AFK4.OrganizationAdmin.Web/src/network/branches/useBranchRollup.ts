import { useLoadable } from '@afk4/ui/react';
import { buildBranchRollup, type BranchRollupEntry, type BranchRollupViewModel } from './branchRollupModel';
import type { BranchProfileDto, OperatorDashboardSummaryDto } from '../../operatorApiClients';

export interface RollupClient {
  getOwnerBranches(signal?: AbortSignal): Promise<{ branchId: string; name: string }[]>;
  getBranchProfile(branchId: string, signal?: AbortSignal): Promise<BranchProfileDto>;
  getBranchSummary(branchId: string, signal?: AbortSignal): Promise<OperatorDashboardSummaryDto>;
}

export type BranchRollupState =
  | { status: 'loading'; retry: () => void }
  | { status: 'error'; error: unknown; retry: () => void }
  // profiles carries the raw profile per branch (null if that branch's profile fetch failed) —
  // BranchesDestination needs the FULL profile, not just name/city, because updateBranchProfile
  // is a full-record PATCH (see branchProfileRequest.ts); the rollup only aggregates KPIs.
  | { status: 'ready'; data: BranchRollupViewModel; profiles: Record<string, BranchProfileDto | null>; retry: () => void };

// Loads the org's branch list, then per-branch profile (name/city) + today's dashboard summary in
// parallel. A branch whose profile/summary call fails still shows up as a row (kpis: null) —
// only a failure of getOwnerBranches itself (the org-wide list) fails the whole screen.
// Клиента может не быть вовсе (сессия ещё не поднялась) — тогда экран честно остаётся в загрузке,
// а не притворяется пустым филиалом через клиент-заглушку.
export function useBranchRollup(client: RollupClient | null, unnamedLabel: string, withSummary = true): BranchRollupState {
  const loaded = useLoadable(
    async (signal) => {
      const c = client!;
      const branches = await c.getOwnerBranches(signal);
      const fetched = await Promise.all(branches.map(async (b) => {
        const [profile, summary] = await Promise.all([
          c.getBranchProfile(b.branchId, signal).catch(() => null),
          withSummary ? c.getBranchSummary(b.branchId, signal).catch(() => null) : Promise.resolve(null)
        ]);
        const entry: BranchRollupEntry = {
          branchId: b.branchId,
          name: profile?.name || b.name || unnamedLabel,
          city: profile?.city ?? '',
          summary
        };
        return { entry, profile };
      }));
      return {
        data: buildBranchRollup(fetched.map((f) => f.entry)),
        profiles: Object.fromEntries(fetched.map((f) => [f.entry.branchId, f.profile])) as Record<string, BranchProfileDto | null>
      };
    },
    [unnamedLabel, withSummary],
    { enabled: client !== null }
  );

  if (loaded.status === 'error') return { status: 'error', error: loaded.error, retry: loaded.retry };
  if (loaded.status === 'loading') return { status: 'loading', retry: loaded.retry };
  return { status: 'ready', data: loaded.data.data, profiles: loaded.data.profiles, retry: loaded.retry };
}
