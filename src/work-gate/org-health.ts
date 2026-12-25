/**
 * The imports of the work-gate family close a cycle with its entry point, so nothing here may read an imported binding at load time (`MAX_WAIT_READS` is a literal).
 * `red-pr-one-decider.test.ts` lists the exemptions from the one-decider rule; this family reads no red state, so none of its files is in that list, and `work-gate.ts` re-exports every name this file exports.
 */
import { REVIEWER_STATE_DIR } from "./vocabulary.ts";
import { defaultRun, repoNow, readWithFirstWaveTogether } from "./reads/read-memo-and-exit.ts";
import { readAgents } from "../agents/herdr-agents.ts";
import { readLatestMerge, readTeamAccess, readReleaseRuns, readReleaseFailures } from "../org-health/sweep-readings.ts";
import { readFleetBuildIncidents } from "../org-health/fleet-build-readings.ts";
import { readRulings, unreadableLine, rulingTick } from "../decisions/ruling-record.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { waitItemOf, parseWaits, isItemWait } from "../holds/wait-condition.ts";
import { rows } from "../plugins/rows.ts";
import { mergeRepositories } from "./org-health/tick-read-scope.ts";
import { boardTruthEffect, readBoardGh } from "./org-health/board-truth-step.ts";
import type { BoardTruthInput } from "./org-health/board-truth-step.types.ts";
import { readMilestoneMoves } from "./org-health/milestone-clock.ts";
import { readRefFacts } from "./org-health/wait-reads-and-hold-lifts.ts";
import { ioSeamsOf, ordersOfTick } from "./org-health/tick-facts-and-seams.ts";
import type { OrgHealthIo, OrgHealthTickInput } from "./org-health/tick-facts-and-seams.types.ts";

export { FLEET_CAPTURES_LEDGER, readFleetCaptures, fleetWaitingFacts, engineerSeats } from "./org-health/fleet-and-idle-facts.ts";
export { OVERDUE_IDLE_CLAIM_MINUTES, IDLE_CLAIM_REASON, claimedRowFacts, overdueFacts, stalledPrFacts, needsHolderAgents } from "./org-health/outcome-clock-facts.ts";
export type { Holders, ClaimMoves } from "./org-health/outcome-clock-facts.types.ts";
export { MAX_WAIT_READS, readRefFacts, readWaitRef, refFactOf, waitTickFacts, readWaitFacts, staleWaitOrders, releaseHoldViaModule, liftResolvedHolds, applyHoldLifts, liftableWaits } from "./org-health/wait-reads-and-hold-lifts.ts";
export { boardTruthNow, readBoardTruthAudit, boardRowsOf, postBoardTruth, readBoardGh, boardTruthEffect, boardTruthOf, boardTruthFact } from "./org-health/board-truth-step.ts";
export type { BoardTruthInput } from "./org-health/board-truth-step.types.ts";
export { readMilestoneMoves } from "./org-health/milestone-clock.ts";
export { reviewGatedFacts, readSweepFact } from "./org-health/tick-facts-and-seams.ts";
export { adopterFacingDeclared, milestoneClockFact, adopterRowKind } from "./org-health/milestone-clock-rows.ts";



/**
 * #2997: THE RULINGS THE TICK RE-READS. Cheap first: no unresolved ruling means NO read at all, so a quiet record costs the tick nothing. A ruling's single-reference
 * checks are read through `readRefFacts` (the open lists, then `gh api`), its population checks from the two lists the tick already holds; a refused list is `null`, which
 * a check reads as unknown and never as a pass. The line posted on the ruling's issue is the tick's one write besides the record.
 * An unreadable record is never read as no rulings: it abandons every ruling in it.
 * @param input the tick's reads and clock
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.now the tick's clock, in epoch milliseconds
 * @param opts the record folder, the command runner and the log, each defaulted
 * @param opts.stateDir the folder that keeps the rulings record
 * @param opts.run runs a `gh` command
 * @param opts.log writes a line for the caller
 */
export function rulingOrdersNow({ prsRead, openRowsRead, now }: { prsRead: any[] | null; openRowsRead: any[] | null; now: number; }, { stateDir = REVIEWER_STATE_DIR, run = defaultRun, log = (line) => process.stderr.write(`${line}\n`) }: { stateDir?: string; run?: (args: string[]) => string; log?: (line: string) => void; } = {}) {
  const record = readRulings(stateDir);
  if (record.status === "unreadable") { log(unreadableLine(stateDir)); return []; }
  const pending = record.rulings.filter((r) => !r.resolved);
  if (pending.length === 0) return [];
  const refs = pending.flatMap((r) => r.checks.flatMap((text) => parseWaits(`Waiting-for: ${text}`)))
    .filter(isItemWait).map((w) => ({ key: w.key, repo: w.repo, number: w.number }));
  const facts = readRefFacts({ refs, open: [...(prsRead ?? []), ...(openRowsRead ?? [])], run });
  const world = { rows: openRowsRead && openRowsRead.map((row) => waitItemOf(row, "row")), prs: prsRead && prsRead.map((pr) => waitItemOf(pr, "pr")), facts };
  return rulingTick({ stateDir, world, now, log, comment: (issue, line) => { rows().commentOnRow({ number: issue, body: line, run }); } });
}

/**
 * agent-org#1225: THE GH READS `orgHealthNow` makes that are not effects, ASKED TOGETHER by `readWithFirstWaveTogether` (the wave `readLanes` uses). The effects stay
 * inside `orgHealthNow`, AFTER these reads and on the data they read, each once: the release incidents (`raiseReleaseIncidents`), the hold releases the lifts make, and the board
 * post. Class repeat is an effect (it files rows), so it stays out of the wave. `releaseFailures` takes the project's runs the wave just read (`known`), as it always did.
 * `onReleaseRuns` hands the project's runs to the canary, which costs no second call.
 * The herdr listing is read once, outside the rehearsal, because `readBoardFacts` would list the herdr agents again inside it.
 * @param args what `orgHealthNow` takes first
 * @param io the seams `orgHealthNow` takes second
 * @param gh the repository, the open rows, the claimed rows' comments, the clock and the hooks the release and board reads report to
 * @param gh.repo the repository the reads are for
 * @param gh.openRowsRead the open rows, `null` when refused
 * @param gh.claimedComments the comments of the claimed rows
 * @param gh.now the tick's clock, in epoch milliseconds
 * @param gh.onReleaseRuns hears the project's release runs
 * @param gh.onBoardTruthOffers hears the board offers the tick made
 */
export function orgHealthTogether(args: Parameters<typeof orgHealthNow>[0], io: Parameters<typeof orgHealthNow>[1], gh: { repo: string; openRowsRead: any[] | null | undefined; claimedComments?: any[] | null; now: number; onReleaseRuns?: (runs: import("../org-health/release-run-readings.types.ts").ReleaseRuns | null) => void; onBoardTruthOffers?: (count: number | null) => void; }) {
  const openRowsRead = gh.openRowsRead ?? null;
  const herdr = openRowsRead === null ? null : readAgents();
  const reads = readWithFirstWaveTogether((run) => readFirstWave(run, { gh, openRowsRead, herdr }));
  gh.onReleaseRuns?.(reads.releaseRuns);
  return orgHealthNow(args, { ...io, ...togetherSeams(reads, gh) });
}

/**
 * The waits are read before the readings, because a hold's excuse is a question about its condition; a refused list (`null`) keeps the hold's label-only excuse, and the two wait readings say unknown.
 * The release runs are read first, because the per-repository read reuses them, and the release failures are read once, because the facts and the incident share them.
 * #2936: THE ORG-HEALTH TICK over what `main` already holds. Reads ONE new thing, the last merge (`GH_READS`); every other fact is a
 * value the tick computed for `decide`: the PRs with their owners, `required`, the offered rows, the #2845 streaks and the primary's
 * drift. `prsRead`/`readyRead` are the RAW reads, `null` for a refusal, because `decideArgs` carries them coalesced to `[]` and
 * a refused read must reach the detector as an unknown. A refusal of the streak read is the counter's own stderr line
 * (`claim-refusals: could not run`), which `repeating-lines.ts` offers if it persists; it reaches here as no streaks.
 *
 * #2980: THE FLEET FACTS ARE PASSED, because `orgHealthReadings` reads an OMITTED `fleet` as "this caller does not ask" -- silent -- so
 * a gate that never passed them had the idle-fleet signal dead for as long as nobody noticed. `openRowsRead` is the raw read for the
 * same reason as `prsRead`. `io` is for the test: the clock, the last merge, the ledger and the log, so nothing here needs a token.
 * #3486: `claimedComments` IS THE CLAIMED ROWS' COMMENTS (`readClaimedRowComments`), `undefined` WHEN THE CALLER DOES NOT ASK, so the claimed rows are not clocked (see `overdueFacts`).
 * #3731: `held` IS THE ORDERS THE GATE WITHHELD THIS TICK FOR A RUNNER START (`holdForGithubIncident`'s `held`), and a pull request one of them names is NOT COUNTED as red: `decided` is
 * the list from BEFORE the hold, so without it the red the gate chose not to wake anyone for tripped `red-pr-unattended` two hours later, a second alarm for a failure the org had
 * decided not to act on. NOTHING IS RECORDED: the next tick with the incident gone holds nothing, so the same red counts again by itself. `undefined` is a caller with no hold.
 * #3448: `pools` IS THE API BUDGETS THIS TICK'S OWN READS NAMED (`readRowsOffBoard` leaves the GraphQL one); EMPTY IS A REFUSED READ AND THE SIGNAL SAYS IT WAS NOT READ, never clear.
 * #4189: `keyedPrsRead` IS THE OPEN PULL REQUESTS OF THE DECLARED REPOSITORIES BESIDE THE FIRST, tagged `repoKey`/`repo`, and it feeds THE WAIT READ ONLY: `prsRead` is the first repository's own list and every other
 * reading here (red, overdue, idle) is about it. Absent, a keyed pull request's hold is never read, so no `Waiting-for` of it is ever lifted or ordered.
 * #4295: `readMilestoneMoves` is the seam for THE EXACT START OF THE MILESTONE CLOCK, called only when the proxy trips it (`exactMilestoneClock`). IT IS THE REAL READ EXACTLY WHEN THE MERGE READ IS: a caller that
 * passes its own `lastMergedAt` reaches no remote (every test does), so it gets no exact read unless it passes one, and the gate's call site passes neither.
 * @param tick the tick's raw reads and decisions, as the gate hands them over
 * @param [io] `readBoardTruth` (#4045) is `undefined` WHEN THE CALLER DOES NOT ASK, which is every test; the gate's call site passes `boardTruthNow`, which reads the closed rows, the merged PRs and herdr (a fixed three calls a tick) and posts the day's table, so no test reaches a remote; `readFleetBuildIncident` (#4405) is `undefined` WHEN THE CALLER DOES NOT ASK, which is every test; the gate's call site passes the real one (ONE `gh api` call a tick, the open `incident` issues), so no test reaches a remote; `readReleaseRuns` (#4001) is `undefined` WHEN THE CALLER DOES NOT ASK, which is every test; the gate's call site passes the real one (ONE `gh api` call a tick, three while the newest release is a failure), so no test reaches a remote; `teamAccess` (#3634) is the team-level read, ONE `gh api` call per declared team each tick (the 2-minute tick is 30 calls an hour of a 5,000-an-hour core pool, 0.6% per team, the same price as `lastMergedAt`), and NO CALL AT ALL for a project that declares no `teamAccess`; a test that must reach no remote passes `() => undefined` `readToolAgreement` (#3533) is `undefined` WHEN THE CALLER DOES NOT ASK, which is every test
 *           and the gate's call site passes the real one, so no test reaches a remote; `readWaits` (#2996) is the test's seam for the
 *           referenced items, so nothing here needs a token; `release` (#3364) is its seam for the hold release, so nothing here runs `pr-hold.ts`
 */
export function orgHealthNow(tick: OrgHealthTickInput, io: OrgHealthIo = {}) {
  return ordersOfTick(tick, ioSeamsOf(io));
}

type TogetherGh = Parameters<typeof orgHealthTogether>[2];

type FirstWaveReads = ReturnType<typeof readFirstWave>;

function readFirstWave(run: (args: string[]) => string, { gh, openRowsRead, herdr }: { gh: TogetherGh; openRowsRead: Parameters<typeof readBoardGh>[0]["openRowsRead"] | null; herdr: ReturnType<typeof readAgents> | null; }) {
  const releaseRuns = readReleaseRuns(run, gh.repo);
  const releaseFailures = readReleaseFailures(run, releaseRepositories(), { known: { [gh.repo]: releaseRuns } });
  const fleetBuild = readFleetBuildIncidents(run, gh.repo);
  const teamAccess = readTeamAccess(run);
  const latest = readLatestMerge(run, mergeRepositories());
  const board = openRowsRead === null ? undefined : readBoardGh({ openRowsRead, claimedComments: gh.claimedComments, now: gh.now, repo: gh.repo, run, agents: () => herdr });
  return { releaseRuns, releaseFailures, fleetBuild, teamAccess, latestMerge: latest, board };
}

/**
 * EVERY REPOSITORY THE ORG RELEASES (agent-org#887): the project's own, then each `dora` repository the declaration lists, each once. Every one of them calls `release-per-merge.yml` from its
 * `release.yml` (measured 2026-10-12: the eight `dora` entries do, and `a11ign/.github`, which is no entry, has no `release.yml`). A declaration that will not parse leaves the project's own, which is
 * what was read before: a stated narrowing, and the declaration's own refusal is said by the reads that need it.
 */
export function releaseRepositories(): string[] {
  try {
    return [...new Set([repoNow(), ...homeProjectDeclaration().dora.map(({ repo }) => repo)])];
  } catch {
    return [repoNow()];
  }
}

function togetherSeams(reads: FirstWaveReads, gh: TogetherGh) {
  return { onBoardTruthOffers: gh.onBoardTruthOffers, lastMergedAt: () => reads.latestMerge, readMilestoneMoves, readReleaseRuns: () => reads.releaseRuns, readReleaseFailures: () => reads.releaseFailures,
    readFleetBuildIncident: () => reads.fleetBuild, teamAccess: () => reads.teamAccess,
    readBoardTruth: (input: BoardTruthInput) => (reads.board === undefined ? undefined : boardTruthEffect(reads.board, input, { repo: gh.repo })) };
}
