/**
 * The gate's lane reads for the other repositories and the primary's tracker, asked in one wave and paced by one pool per process.
 */
import type { Pacing } from "./pacing.types.ts";
import { pacingNow, pacingOn, unpacedNow } from "./pacing.ts";
import { defaultRun, readWithFirstWaveTogether, runBatch } from "./reads/read-memo-and-exit.ts";
import { otherScopesForTick, primaryLanes } from "./reads.ts";
import { readTrackerLanes } from "./tick.ts";
import { readLanes } from "./tick/tick-decisions-and-flags.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { type Scope, scopesOf } from "./vocabulary.ts";
import type { GhRunInRepository } from "./index.types.ts";
import type { ScopeLanesRead } from "./tick-lane-reads.types.ts";

/**
 * (agent-org#1240) THE POOL THIS TICK LEFT, read ONCE PER PROCESS: `readOtherScopes` (inside the first wave, which asks it twice) and `main` both
 * ask it, so the probe is one call. Flag off, it reads nothing and paces nothing.
 */
let tickPool: Pacing | undefined;

/**
 * (#3566, slice 6) THE TRACKER LANES AND THE OTHER REPOSITORIES' LISTS, ONE WAVE. `readTrackerLanes` and `readOtherScopes` each made their first reads
 * together, but one after the other: a gate run with its spawns traced showed the tracker's three calls as one batch (1.7 s) and the other repositories'
 * seven as the next (1.3 s), neither needing the other's answer. Asked here, the calls of both go out as one batch and cost the slowest. The readers
 * are called with the rehearsal's own `run`, so they make no batch of their own, and only WHEN the waiting happens moves. It is asked AFTER the outage
 * check, as slice 5 asks the tracker lanes (an outage tick must not ask more refused questions), and so `readPrs` and `readReadyRows`, which that check
 * reads, stay outside it.
 * @param run how commands run, `defaultRun` by default
 * @param batch the batch runner, `runBatch` for `gh` itself and none for a `run` handed in
 */
export function readLanesAfterOutageCheck(run: GhRunInRepository = defaultRun, batch: typeof runBatch | undefined = run === defaultRun ? runBatch : undefined) {
  return readWithFirstWaveTogether((read) => ({ ...primaryLanes(read, homeScopeOf(), { read: () => readTrackerLanes(read), skipped: { promotableRows: null, chairmanBlocked: null, openRowsRead: null } }), otherScopes: readOtherScopes(read) }), { run, batch });
}

/**
 * Every NON-PRIMARY scope the declaration lists, with its lanes read ONCE. Empty for one project, which is what keeps one project's orders
 * identical to what they were. #3095: read BEFORE the primary's own B4 comparison, because that comparison needs these pull requests too,
 * and handed on to `otherScopeTicks` so it is not a second read.
 * (#3566) THEIR FIRST READS GO OUT TOGETHER (`readWithFirstWaveTogether`), one wait for the repositories instead of one per repository.
 * @param run how commands run, `defaultRun` by default
 *  @param batch the batch runner: `runBatch` for `gh` itself, none for a `run` handed in
 */
export function readOtherScopes(run: GhRunInRepository = defaultRun, batch: typeof runBatch | undefined = run === defaultRun ? runBatch : undefined): ScopeLanesRead[] {
  const scopes = scopesOf([homeProjectDeclaration()]).filter((scope) => scope.key !== "");
  const wanted = otherScopesForTick(run, { scopes, pacing: tickPacing() });
  return readWithFirstWaveTogether((aimed) => wanted.map((scope) => ({ scope, read: readLanes(scope, aimed) })), { run, batch });
}

export function tickPacing(): Pacing {
  // eslint-disable-next-line unicorn/no-top-level-assignment-in-function -- the gate's source test (gate-graphql-pacing.test.ts) matches this exact line, so it stays as written
  tickPool ??= pacingOn() ? pacingNow(defaultRun) : unpacedNow();
  return tickPool;
}

/** The primary's own scope: the declaration's key `""`, which `scopesOf` gives first. `undefined` if the declaration names none, and the primary is then always read. */
export function homeScopeOf(): Scope | undefined {
  return scopesOf([homeProjectDeclaration()]).find((scope) => scope.key === "");
}
