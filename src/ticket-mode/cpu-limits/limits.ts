// @ts-check
/**
 * The CPU limit of each run's scope and each leased command's scope (HEY-477, `docs/adr/0036-a-scope-is-held-to-its-cores-by-a-quota.md`). PURE.
 *
 * A SCOPE'S LIMIT IS ITS SHARE AND AN EQUAL PART OF WHAT IS FREE. A leased command's share is its lease's jobs. A run's own scope, where a bare command runs, has one core, or the jobs of that run's leases that have
 * no scope when that is more. Nothing is free while an ask that cores could help waits for a lease; one short of memory is not counted, since holding the others to their share gives it nothing. A lease keeps its cores while its command is quiet.
 *
 * A WIDE LEASE'S SCOPE GETS NO ANSWER FOR ITS FIRST {@link WIDE_START_MS} (HEY-528), so it keeps the quota of a core a worker that it started with while its runner sizes its pool.
 *
 * A COMMAND'S SCOPE WITH NO LEASE GETS NO ANSWER, so its limit stays as it is: after a restart the holders need a few seconds to come back (ADR 0030).
 */
import type { ScopeSample } from "../host-pressure/sample.types.ts";
import type { Ledger } from "../jobserver/index.types.ts";
import { isWide } from "../jobserver/ledger.ts";
import { unscopedJobs } from "../jobserver/run-cores.ts";
import { WIDE_START_MS } from "../jobserver/wide.ts";
import type { LimitsLook, ScopeLimit, SharedScope } from "./limits.types.ts";

/** A run's own scope is named after its unit and the time it was made; a command's has `-cmd-` in it. */
const RUN_OWN_SCOPE = /^agent-org-run-[^-]+-\d+\.scope$/;

/** A scope that uses this much of its share would use more, so what is free is divided among such scopes. */
const GROWING_SHARE = 0.8;

/** The limit of each scope of `sample` that has one to be held to, on the ledger `leases`, with `waiting` asks and rounds for cores, at the time `now`. */
export function cpuLimits({ leases, waiting, sample, now }: LimitsLook): ScopeLimit[] {
  const shared = sample.scopes.flatMap((scope) => sharedScope(leases, scope));
  const free = waiting > 0 ? 0 : freeCores(leases, shared, sample.cores);
  const growers = shared.filter(({ scope, share }) => (scope.cores ?? 0) >= GROWING_SHARE * share).length;
  const part = Math.floor(free / Math.max(1, growers));
  const starting = new Set(leases.filter((lease) => isWide(lease) && now - lease.at < WIDE_START_MS).map((lease) => lease.scope));
  return shared.filter(({ scope }) => !starting.has(scope.scope)).map(({ scope, share }) => ({ scope: scope.scope, cores: share + part >= sample.cores ? null : share + part }));
}

/** `scope` with its share of the host on the ledger `leases`, as a list of one, or none for a command's scope that no lease names. PURE. */
function sharedScope(leases: Ledger, scope: ScopeSample): SharedScope[] {
  const lease = leases.find((each) => each.scope === scope.scope);
  if (lease !== undefined) return [{ scope, share: Math.max(1, lease.jobs) }];
  return RUN_OWN_SCOPE.test(scope.scope) ? [{ scope, share: Math.max(1, unscopedJobs(leases, scope.unit)) }] : [];
}

/** The host's `cores` that no lease of `leases` holds, less what each run's own scope of `shared` uses up to one core; one with no figure yet is counted as using it. Never under 0. PURE. */
function freeCores(leases: Ledger, shared: readonly SharedScope[], cores: number): number {
  const booked = leases.reduce((sum, lease) => sum + lease.jobs, 0);
  const own = shared.filter(({ scope }) => RUN_OWN_SCOPE.test(scope.scope)).reduce((sum, { scope }) => sum + Math.min(1, scope.cores ?? 1), 0);
  return Math.max(0, cores - booked - own);
}
