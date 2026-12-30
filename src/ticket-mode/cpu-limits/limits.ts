// @ts-check
/**
 * The CPU limit of each run's scope and each leased command's scope (HEY-477, `docs/adr/0036-a-scope-is-held-to-its-cores-by-a-quota.md`). PURE.
 *
 * A SCOPE'S LIMIT IS ITS SHARE AND AN EQUAL PART OF WHAT IS FREE. A leased command's share is its lease's jobs. A run's own scope, where a bare command runs, has one core, or the jobs of that run's leases that have
 * no scope when that is more. Nothing is free while an ask that cores could help waits for a lease; one short of memory is not counted, since holding the others to their share gives it nothing. A lease keeps its cores while its command is quiet.
 *
 * A LEASE THAT LENT CORES KEEPS THEM IN ITS LIMIT while nobody else is booked them (HEY-616, `jobserver/resizing/loans.ts`): they are part of its share. Once some are, it is held to what is left and gets no part of what is free.
 *
 * A WIDE LEASE'S SCOPE GETS NO ANSWER FOR ITS FIRST {@link WIDE_START_MS} (HEY-528), so it keeps the quota of a core a worker that it started with while its runner sizes its pool.
 *
 * A COMMAND'S SCOPE WITH NO LEASE GETS NO ANSWER, so its limit stays as it is: after a restart the holders need a few seconds to come back (ADR 0030).
 */
import type { ScopeSample } from "../host-pressure/sample.types.ts";
import { isWide } from "../jobserver/booking/ledger.ts";
import { runCores, unscopedJobs } from "../jobserver/booking/run-cores.ts";
import type { Ledger } from "../jobserver/index.types.ts";
import { freeLoans } from "../jobserver/resizing/loans.ts";
import { WIDE_START_MS } from "../jobserver/resizing/wide.ts";
import type { LimitsLook, ScopeLimit, SharedHost, SharedScope } from "./limits.types.ts";

/** A run's own scope is named after its unit and the time it was made; a command's has `-cmd-` in it. */
const RUN_OWN_SCOPE = /^agent-org-run-[^-]+-\d+\.scope$/;

/** A scope that uses this much of its share would use more, so what is free is divided among such scopes. */
const GROWING_SHARE = 0.8;

/** The limit of each scope of `sample` that has one to be held to, on the ledger `leases`, with `waiting` asks and rounds for cores, at the time `now`, with `runs` live ones. */
export function cpuLimits({ leases, waiting, sample, now, runs = 0 }: LimitsLook): ScopeLimit[] {
  const loans = freeLoans(leases, sample, runCores(leases, sample, runs));
  const shared = sample.scopes.flatMap((scope) => sharedScope(leases, loans, scope));
  const free = waiting > 0 ? 0 : freeCores(leases, loans, { shared, cores: sample.cores });
  const growers = shared.filter(({ scope, share }) => (scope.cores ?? 0) >= GROWING_SHARE * share).length;
  const part = Math.floor(free / Math.max(1, growers));
  const starting = new Set(leases.filter((lease) => isWide(lease) && now - lease.at < WIDE_START_MS).map((lease) => lease.scope));
  return shared.filter(({ scope }) => !starting.has(scope.scope)).map(({ scope, share, isTaken }) => limitOf(scope.scope, share + (isTaken === true ? 0 : part), sample.cores));
}

/** `scope` held to `cores` of a host of `most`: no limit when that is all of them. PURE. */
const limitOf = (scope: string, cores: number, most: number): ScopeLimit => ({ scope, cores: cores >= most ? null : cores });

/** `scope` with its share of the host on the ledger `leases`, whose free `loans` are part of their lenders' shares, as a list of one, or none for a command's scope that no lease names. PURE. */
function sharedScope(leases: Ledger, loans: ReadonlyMap<string, number>, scope: ScopeSample): SharedScope[] {
  const lease = leases.find((each) => each.scope === scope.scope);
  if (lease !== undefined) {
    const free = loans.get(lease.id) ?? 0;
    return [{ scope, share: Math.max(1, lease.jobs + free), ...(free < (lease.lent ?? 0) && { isTaken: true as const }) }];
  }
  return RUN_OWN_SCOPE.test(scope.scope) ? [{ scope, share: Math.max(1, unscopedJobs(leases, scope.unit)) }] : [];
}

/** The host's `cores` that no lease of `leases` holds, nor has free of its loan (`loans`), less what each run's own scope of `shared` uses up to one core; one with no figure yet is counted as using it. Never under 0. PURE. */
function freeCores(leases: Ledger, loans: ReadonlyMap<string, number>, { shared, cores }: SharedHost): number {
  const booked = leases.reduce((sum, lease) => sum + lease.jobs + (loans.get(lease.id) ?? 0), 0);
  const own = shared.filter(({ scope }) => RUN_OWN_SCOPE.test(scope.scope)).reduce((sum, { scope }) => sum + Math.min(1, scope.cores ?? 1), 0);
  return Math.max(0, cores - booked - own);
}
