// @ts-check
/**
 * The CPU limit of each run's scope and each leased command's scope (HEY-477, `docs/adr/0036-a-scope-is-held-to-its-cores-by-a-quota.md`). PURE.
 *
 * A SCOPE'S LIMIT IS ITS SHARE AND AN EQUAL PART OF WHAT IS FREE. A leased command's share is its lease's jobs. A run's own scope, where a bare command runs, has one core, or the jobs of that run's leases that have
 * no scope when that is more. That bare command is in the run's bare scope (HEY-676, `run-scope/bare-scope.ts`), which gets this limit; the run's own scope beside it, with the agent, is held to {@link AGENT_CORES} cores
 * whatever else runs. A run with no bare scope in the sample has its bare commands in its own scope, which gets the limit. A review's scope has its commands and its agent, so it gets one core more. Nothing is free while an ask that cores could help waits for a lease; one short of memory is not counted, since holding the others to their share gives it nothing. A lease keeps its cores while its command is quiet.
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
import { isReviewScope } from "../review-cap/review-scope.ts";
import { bareScopeName, isBareScope } from "../run-scope/end-left-scopes/scope-names.ts";
import type { LimitsLook, ScopeLimit, SharedHost, SharedScope } from "./limits.types.ts";

/** A run's own scope is named after its unit and the time it was made; a command's has `-cmd-` in it. */
const RUN_OWN_SCOPE = /^agent-org-run-[^-]+-\d+\.scope$/;

/** The cores the agent's scope is held to when the run's bare commands are in a scope of their own: what it starts itself must not take the host at the highest weight. */
export const AGENT_CORES = 4;

/** A scope that uses this much of its share would use more, so what is free is divided among such scopes. */
const GROWING_SHARE = 0.8;

/** The limit of each scope of `sample` that has one to be held to, on the ledger `leases`, with `waiting` asks and rounds for cores, at the time `now`, with `runs` live ones. */
export function cpuLimits({ leases, waiting, sample, now, runs = 0 }: LimitsLook): ScopeLimit[] {
  const loans = freeLoans(leases, sample, runCores(leases, sample, runs));
  const agents = agentScopes(sample.scopes);
  const agentNames = new Set(agents.values().map(({ scope }) => scope));
  const shared = sample.scopes.filter(({ scope }) => !agentNames.has(scope)).flatMap((scope) => sharedScope(leases, loans, scope)).map((each) => withAgentUse(each, agents));
  const free = waiting > 0 ? 0 : freeCores(leases, loans, { shared, cores: sample.cores });
  const growers = shared.filter(({ scope, share }) => (scope.cores ?? 0) >= GROWING_SHARE * share).length;
  const part = Math.floor(free / Math.max(1, growers));
  const starting = new Set(leases.filter((lease) => isWide(lease) && now - lease.at < WIDE_START_MS).map((lease) => lease.scope));
  const limits = shared.filter(({ scope }) => !starting.has(scope.scope)).map(({ scope, share, isTaken }) => limitOf(scope.scope, share + spareOf(scope.scope) + (isTaken === true ? 0 : part), sample.cores));
  return [...limits, ...agentNames.values().map((scope) => limitOf(scope, AGENT_CORES, sample.cores))];
}

/** The run's own scopes of `scopes` whose bare scope is among them, each by the name of that bare scope. PURE. */
function agentScopes(scopes: readonly ScopeSample[]): ReadonlyMap<string, ScopeSample> {
  const names = new Set(scopes.map(({ scope }) => scope));
  return new Map(scopes.flatMap((own) => {
    const bare = bareScopeName(own.scope);
    return bare !== null && names.has(bare) ? [[bare, own] as const] : [];
  }));
}

/** `shared`, with the agent's scope beside it when it is a bare scope that has one among `agents`: what both use is one run's. PURE. */
function withAgentUse(shared: SharedScope, agents: ReadonlyMap<string, ScopeSample>): SharedScope {
  const agent = agents.get(shared.scope.scope);
  return agent === undefined ? shared : { ...shared, agent };
}

/** The cores `scope` gets beside its share: one for a review's, whose agent must not wait for its own command. PURE. */
const spareOf = (scope: string): number => (isReviewScope(scope) ? 1 : 0);

/** Whether `scope` is where a run's bare commands are: its bare scope, or its own. PURE. */
const hasBareCommands = (scope: string): boolean => RUN_OWN_SCOPE.test(scope) || isBareScope(scope);

/** `scope` held to `cores` of a host of `most`: no limit when that is all of them. PURE. */
const limitOf = (scope: string, cores: number, most: number): ScopeLimit => ({ scope, cores: cores >= most ? null : cores });

/** `scope` with its share of the host on the ledger `leases`, whose free `loans` are part of their lenders' shares, as a list of one, or none for a command's scope that no lease names. PURE. */
function sharedScope(leases: Ledger, loans: ReadonlyMap<string, number>, scope: ScopeSample): SharedScope[] {
  const lease = leases.find((each) => each.scope === scope.scope);
  if (lease !== undefined) {
    const free = loans.get(lease.id) ?? 0;
    return [{ scope, share: Math.max(1, lease.jobs + free), ...(free < (lease.lent ?? 0) && { isTaken: true as const }) }];
  }
  return hasBareCommands(scope.scope) ? [{ scope, share: Math.max(1, unscopedJobs(leases, scope.unit)) }] : [];
}

/** The host's `cores` that no lease of `leases` holds, nor has free of its loan (`loans`), less what each run's bare commands and agent, of `shared`, use up to one core; a run with no figure yet is counted as using it. Never under 0. PURE. */
function freeCores(leases: Ledger, loans: ReadonlyMap<string, number>, { shared, cores }: SharedHost): number {
  const booked = leases.reduce((sum, lease) => sum + lease.jobs + (loans.get(lease.id) ?? 0), 0);
  const own = shared.filter(({ scope }) => hasBareCommands(scope.scope)).reduce((sum, each) => sum + ownUse(each), 0);
  return Math.max(0, cores - booked - own);
}

/** What a run uses of one core: its `scope` and, beside a bare scope, its `agent`'s. One with no figure counts as the whole core. PURE. */
function ownUse({ scope, agent }: SharedScope): number {
  const beside = agent === undefined ? 0 : agent.cores ?? 1;
  return Math.min(1, (scope.cores ?? 1) + beside);
}
