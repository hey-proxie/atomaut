/**
 * The tick's claim releases: performs each release the gate orders (declines the claim, closes a spare's workspace, comments on the row, keeps a tree that holds work).
 */
import { writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { REPO } from "../../project/project-identity.ts";
import { SESSION_PREFIX, READY_LABEL } from "../../project/project-vocabulary.ts";
import { holderWorkAtRisk, workAtRisk, gitRun, KEPT_CLAIMS_FILE, readJsonObject } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import type { LiveAgent } from "../index.types.ts";
import type { ReleasePlan } from "./release-row-comments.types.ts";
import { statMtime, writeJsonObject, doesPathExist } from "../../claims/claim-stall.ts";
import { firstLine, herdrAgentName } from "../../agents/herdr-agents.ts";
import { guardedGh, rowMention } from "../exit-and-limits.ts";
import type { SpareInstance } from "../exit-and-limits.types.ts";
import { CLAIM_LANDED, ROW_CLAIM, defaultExec } from "../release-line-and-seats/claim-spawner.ts";
import { keyedClone } from "../release-line-and-seats/kept-trees-and-claim-target.ts";
import type { KeptClaim } from "../release-line-and-seats/kept-trees-and-claim-target.types.ts";
import { launchWorktree, verdictLine } from "../release-line-and-seats/claim-launch-and-release.ts";
import { trackerRepositoryOf } from "../fyi-queue.ts";
import { spawnEnvironment } from "../pull-request-spawn-orders.ts";
import { isSpareRole } from "../merge-queue-wait.ts";
import { appendSpareCycle, readSpareRegistry } from "../fyi-delivery-and-limits.ts";
import { sparePathsFrom } from "../session-endings.ts";
import { rows } from "../../plugins/rows.ts";
import { attempt } from "../../lib/attempt.ts";
import { defaultRun } from "../../reviewer/reviewer-gate-sync.ts";
import { workspaceIdOf } from "./spare-teardown.ts";
import { releaseComment } from "./release-row-comments.ts";
import type {
  CloseWorkspaceInput, DeclineInput, DeclineResult, FinishReleaseInput, GuardedStep, KeepInstanceInput, KeptRecordInput, MergedClaimPart,
  PerformClaimReleasesOptions, PerformedLineInput, PerformedReleases, PerformReleasesOptions, ReleasableOrder, ReleaseCycleFacts, ReleaseContext,
  ReleaseDependencies, ReleaseHold, ReleaseOutcome, ReleaseRefusal, ReleaseRequest, RememberKeptTreeInput, SettleReleaseInput,
  ReleaseSite, ReleaseStep, ReleaseStepAtSite,
} from "./claim-releases.types.ts";

/**
 * The claim releases in this tick's orders, PERFORMED, and the orders that are left. A release is an order that carries a `release`: it
 * asks nobody anything, so it never reaches the ledger or `deliver`, and the gate emits it again next tick until the label is off. FIRST, before
 * anything is delivered, because it changes who holds which row and everything after reads that.
 * A release that did not land is not quiet: it is retried next tick, and the tick says so with the same exit an undelivered order gets.
 * @param orders the tick's orders; those carrying a `release` are performed here
 * @param agents the workspace's agents, by label and status
 * @param given the ledger path and the host layout
 * @param given.ledgerPath the delivery ledger
 * @param given.hostLayout the worktrees directory and the primary checkout
 * @returns the orders that remain, one line per release that did not land, and the seats
 *   whose workspace a release closed: herdr's listing was read BEFORE this, so it still shows them, and an order sent to one is refused `agent_not_found`
 */
export function performReleases<Order extends ReleasableOrder>(orders: Order[], agents: LiveAgent[], { ledgerPath, hostLayout }: PerformReleasesOptions): PerformedReleases<Order> {
  const requests = orders.flatMap((o) => (o.release === undefined ? [] : [o.release]));
  const goneSeats: Map<string, string> = new Map();
  const lines = performClaimReleases(requests, agents, { ledgerPath, host: hostLayout, goneSeats });
  for (const line of lines) process.stdout.write(`${line}\n`);
  const failed = lines.filter((line) => line.startsWith("NOT RELEASED")).map((line) => `claim release not done -- ${line.slice("NOT RELEASED ".length)}`);
  return { orders: orders.filter((o) => o.release === undefined), failed, goneSeats };
}

/**
 * The tick's releases, performed with the real host: `herdr`, `node row-claim`, `gh`, `git`. NEVER THROWS -- a release that cannot run is a
 * line on stderr naming what to look at, and the gate emits the order again next tick. Returns one line per release for the tick log.
 * `goneSeats` is told every seat whose workspace a release closed, which is how the tick knows not to send it an order.
 * @param requests the release requests to perform
 * @param agents the workspace's agents, by label and status
 * @param given the ledger path, the host layout, the clock and the seats the releases closed
 * @param given.ledgerPath the delivery ledger
 * @param given.host the worktrees directory and the primary checkout
 * @param given.now the clock, `Date.now()` unless given
 * @param given.goneSeats the seats whose workspace a release closed, keyed by session
 */
export function performClaimReleases(requests: ReleaseRequest[], agents: LiveAgent[], { ledgerPath, host, now = Date.now(), goneSeats }: PerformClaimReleasesOptions): string[] {
  const lines: string[] = [];
  const paths = sparePathsFrom(ledgerPath);
  const keptPath = keptClaimsPath(ledgerPath);
  for (const request of requests) {
    lines.push(releaseLineOf({ request, agents, host, now, goneSeats, paths, keptPath }));
  }
  return lines;
}

function releaseLineOf(arguments_: Parameters<typeof performedLine>[0]): string {
  try {
    return performedLine(arguments_);
  } catch (error) {
    return `NOT RELEASED #${arguments_.request.row}: release FAILED (${firstLine(error)})`;
  }
}

function performedLine({ request, agents, host, now, goneSeats, paths, keptPath }: PerformedLineInput): string {
  const result = performRelease(request, releaseDependenciesOf({ agents, host, now, paths, keptPath }));
  noteGoneSeat(goneSeats, request, result.gone);
  return `${result.released ? "RELEASED" : "NOT RELEASED"} ${result.why}`;
}

function releaseDependenciesOf({ agents, host, now, paths, keptPath }: ReleaseContext): ReleaseDependencies {
  return { ...releaseRunnersOf(), ...releaseHostOf({ agents, host, now }), ...releaseLedgersOf({ paths, keptPath, now }) };
}

function releaseRunnersOf(): Pick<ReleaseDependencies, "run" | "exec" | "io" | "isSpare" | "env" | "gh"> {
  return {
    run: defaultRun,
    exec: defaultExec,
    io: { git: gitRun, exists: doesPathExist, mtime: statMtime },
    isSpare: (label) => isSpareRole(label),
    env: spawnEnvironment(),
    gh: guardedGh,
  };
}

function releaseHostOf({ agents, host, now }: Pick<ReleaseContext, "agents" | "host" | "now">): Pick<ReleaseDependencies, "now" | "agents" | "host" | "warn"> {
  return {
    now,
    agents,
    host: { ...host, exists: existsSync },
    warn: (line) => {
      process.stderr.write(`${line}\n`);
    },
  };
}

function releaseLedgersOf({ paths, keptPath, now }: Pick<ReleaseContext, "paths" | "keptPath" | "now">): Pick<ReleaseDependencies, "cycle" | "dropInstance" | "keepInstance" | "remember"> {
  return {
    cycle: (cycle) => appendSpareCycle(paths.cycles, cycle),
    dropInstance: (role) => dropInstanceFrom(paths, role),
    keepInstance: (role, row) => keepInstanceIn(paths, { role, row, now }),
    remember: (row, kept) => rememberKept(keptPath, row, kept),
  };
}

function dropInstanceFrom(paths: ReturnType<typeof sparePathsFrom>, role: string): SpareInstance | undefined {
  const registry = readSpareRegistry(paths.registry);
  const gone = registry[role];
  delete registry[role];
  writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
  return gone;
}

function keepInstanceIn(paths: ReturnType<typeof sparePathsFrom>, { role, row, now }: KeepInstanceInput): SpareInstance {
  const registry = readSpareRegistry(paths.registry);
  const before = registry[role] ?? { spawnedAt: now, rows: [] };
  registry[role] = { spawnedAt: before.spawnedAt, rows: [...new Set([...before.rows, row])] };
  writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
  return registry[role];
}

function rememberKept(keptPath: string, row: number, kept: KeptClaim | null): void {
  const all = readKeptClaims(keptPath);
  if (kept === null) {
    delete all[row];
  } else {
    all[row] = kept;
  }
  writeKeptClaims(keptPath, all);
}

function noteGoneSeat(goneSeats: Map<string, string> | undefined, request: ReleaseRequest, gone: boolean | undefined): void {
  if (gone === true) goneSeats?.set(request.session, `its workspace was closed by the release of #${request.row}`);
}

/**
 * Where the kept-worktree records live: beside the wake ledger, with the org's other state.
 * @param ledgerPath the delivery ledger the records sit beside
 */
export function keptClaimsPath(ledgerPath: string) {
  return `${dirname(ledgerPath)}/${KEPT_CLAIMS_FILE}`;
}

/**
 * PERFORM ONE RELEASE (a closed row's interrupts a working instance and leaves its workspace for `spareDecision`). Refuses BEFORE any write when the fresh read of the holder's tree disagrees with the gate's (blocked and merged
 * only); ends a spare's workspace FIRST -- so nothing it does can race the read -- then takes the claim back with `row-claim decline`, run
 * AS THE HOLDER (decline releases only its own session's claim) from the holder's launch worktree; then comments, records and cleans.
 *
 * A REQUEST OF ANOTHER TRACKER'S ROW (`tracker`) does all of it THERE: the row is read and commented on in that tracker's repository, the decline
 * carries `--tracker=<key>`, and the tree is read and the launch worktree made in the host's clone of it ({@link releaseSite}). A tracker that cannot be read is
 * `null` to {@link stillHolds} -- never "no longer held" -- and nothing is changed.
 *
 * ORDER IS RECOVERABLE AT EVERY STEP. A workspace that will not close aborts with nothing changed; a decline that fails after the close
 * leaves a claimed row and no process, which the gate emits again next tick (the stall persists) and this finds `absent`, so the retry
 * closes nothing and declines. The cycle line is written LAST, once, only when the claim actually came off.
 *
 * `--predecessor-gone` rides on the decline only when the holder's workspace was closed or was already absent, never for a standing engineer, whose process is deliberately left
 * running. A stalled release that never confirmed death must not let a later same-session claim adopt a tree still in use.
 * @param request the release request
 * @param dependencies the host's facts and seams for a release
 * @returns `gone` is true when this release closed the holder's workspace: from then on the
 *   seat is not a place to send an order, and the tick that did it must not send one
 */
export function performRelease(request: ReleaseRequest, dependencies: ReleaseDependencies): ReleaseOutcome {
  const site = releaseSite(request, dependencies);
  if ("refusal" in site) return { released: false, why: `${rowOf(request)}: ${site.refusal} -- not released, retried next tick` };
  const plan = releasePlan(request, dependencies, site);
  if ("refusal" in plan) return { released: false, why: plan.refusal };
  const closed = closeForRelease(request, dependencies);
  if (closed === "failed") return { released: false, why: closeRefusalOf(request) };
  const declined = declineAsHolder({ request, dependencies, site, keep: plan.keep, closed });
  if ("refused" in declined) return { released: false, why: declined.refused };
  const why = finishRelease({ request, dependencies, site, plan, output: declined.output });
  return { released: true, gone: closed === "closed", why };
}

function closeForRelease(request: ReleaseRequest, dependencies: ReleaseDependencies): "interrupted" | "kept" | "failed" | "closed" | "absent" {
  return request.why === "closed" ? interruptHolder(request, dependencies) : closeHolder(request.session, dependencies);
}

function closeRefusalOf(request: ReleaseRequest): string {
  return `${request.session}${request.why === "closed" ? " could not be interrupted" : "'s workspace could not be closed"} -- nothing was changed`;
}

function declineAsHolder({ request, dependencies, site, keep, closed }: DeclineInput): DeclineResult {
  const launch = launchWorktree(request.session, { exec: dependencies.exec, exists: dependencies.host.exists,
    worktreesDir: dependencies.host.worktreesDir, primary: site.primary });
  if ("refusal" in launch) return { refused: `no launch worktree for ${request.session} (${launch.refusal})` };
  const isConfirmedGone = closed === "closed" || closed === "absent";
  const ran = dependencies.exec("node", declineArguments(request, { keep, confirmedGone: isConfirmedGone }), { cwd: launch.dir, env: dependencies.env });
  if (!(/^DECLINED/m.test(ran.output) && CLAIM_LANDED.includes(Number(ran.status)))) {
    return { refused: `decline of ${rowOf(request)} as ${request.session} did not land (${verdictLine(ran.output)})` };
  }
  return { output: ran.output };
}

function finishRelease({ request, dependencies, site, plan, output }: FinishReleaseInput): string {
  settleRelease({ request, plan: { ...plan, restored: new RegExp(`restored to \`${READY_LABEL}\``).test(output) }, dependencies, site });
  recordReleaseCycle(request, dependencies, { kept: plan.keep });
  return `${rowOf(request)} (${request.session}, ${request.why}): ${plan.keep ? `worktree KEPT at ${request.worktree}` : "nothing kept"}`;
}

/**
 * `#747` for the home tracker's row and `agent-org#747` for another's, the spelling a refusal and a line in the journal use for it.
 * @param request the release request
 */
function rowOf(request: ReleaseRequest): string {
  return rowMention({ key: trackerKeyOf(request), number: request.row });
}

/**
 * The tracker key of the request's row: the empty key is the home tracker's, whether `tracker` is absent or empty.
 * @param request the release request
 */
function trackerKeyOf(request: ReleaseRequest): string {
  return request.tracker ?? "";
}

/**
 * The arguments of the `decline` call that releases the claim: the row, the session, the tracker key when it is not the home one, the worktree hold,
 * the predecessor's death and the answer.
 * @param request the release request
 * @param hold the worktree hold and the predecessor's death
 * @param hold.keep whether the worktree is kept
 * @param hold.confirmedGone whether the holder's death was confirmed
 * @returns the arguments
 */
function declineArguments(request: ReleaseRequest, hold: ReleaseHold): string[] {
  return [ROW_CLAIM, "decline", String(request.row), `--session=${request.session}`,
    ...(trackerKeyOf(request) === "" ? [] : [`--tracker=${trackerKeyOf(request)}`]),
    ...(hold.keep ? ["--keep-worktree"] : []), ...(hold.keep && hold.confirmedGone ? ["--predecessor-gone"] : []),
    ...(request.answer === undefined ? [] : [`--answer=${request.answer}`])];
}

/**
 * A spare's line in `spare-cycles` for a claim taken back: `clean: false` and `released`, which {@link isReleaseLine} makes neither a
 * reset nor a count. Written only when the release LANDED, so a failed one leaves no line and is retried without a duplicate.
 * A closed row's instance is still running: its registry entry stays, with the row in it, so `spareDecision` ends it as a finished one (it holds no
 * open row) and not as one that "never claimed", since a row closed within one tick of its claim was never seen held.
 * @param request the release request
 * @param dependencies the host's facts and seams for a release
 * @param given the release's outcome
 * @param given.kept whether the worktree was kept
 */
function recordReleaseCycle(request: ReleaseRequest, dependencies: ReleaseDependencies, { kept }: ReleaseCycleFacts) {
  if (!dependencies.isSpare(request.session)) return;
  const instance = request.why === "closed" ? dependencies.keepInstance(request.session, request.row) : dependencies.dropInstance(request.session);
  const rows = [...new Set([...(instance?.rows ?? []), request.row])];
  dependencies.cycle({ role: request.session, row: request.row, at: dependencies.now, rows, clean: false, released: request.why,
    why: `claim on ${rowOf(request)} released (${request.why}); ${kept ? "worktree and unpushed work kept" : "nothing kept"}` });
}

/**
 * Everything after the label edit landed, each step alone in its own guard: a comment that cannot be posted, a record that cannot be
 * written and a branch that cannot be deleted are SAID and do not undo a release that has happened.
 * The kept-tree ledger is keyed by the first tracker's row number, so a keyed release writes nothing to it: under the bare number it would be the record of a home row of the same number, and `null` would delete that row's.
 * A tree with nothing in it also leaves an empty local branch, which `decline` does not delete and the respawn's claim then refuses over. The branch is deleted with `-d`, never `-D`: that refuses a branch that holds anything git cannot find elsewhere.
 * @param given the release request, the release's plan, the host's facts and seams, and the site
 * @param given.request the release request
 * @param given.plan whether the worktree is kept, its work, and whether its branch is on origin
 * @param given.dependencies the host's facts and seams for a release
 * @param given.site the repository and primary checkout the release reads
 */
function settleRelease({ request, plan, dependencies, site }: SettleReleaseInput) {
  guardedStep({ request, dependencies, what: "post the release comment", act: () => {
    rows().postRowComment({ repo: site.repo, row: request.row, body: releaseComment(request, plan), run: dependencies.gh });
  } });
  if (trackerKeyOf(request) === "") rememberKeptTree({ request, plan, dependencies });
  if (!plan.keep && request.branch !== null) deleteEmptyBranch({ request, dependencies, site });
}

function rememberKeptTree({ request, plan, dependencies }: RememberKeptTreeInput): void {
  guardedStep({ request, dependencies, what: "record the kept worktree", act: () => {
    dependencies.remember(request.row, keptRecordOf({ request, plan, now: dependencies.now }));
  } });
}

function keptRecordOf({ request, plan, now }: KeptRecordInput): KeptClaim | null {
  return plan.keep && request.worktree !== null && request.branch !== null
    ? { worktree: request.worktree, branch: request.branch, from: request.session, at: now, why: request.why,
      dirty: plan.work.dirty, unpushed: plan.work.unpushed } : null;
}

function deleteEmptyBranch({ request, dependencies, site }: ReleaseStepAtSite): void {
  guardedStep({ request, dependencies, what: "delete the empty local branch", act: () => {
    dependencies.io.git(site.primary, ["branch", "-d", (request.branch as string)]);
  } });
}

function guardedStep({ request, dependencies, what, act }: GuardedStep): void {
  const done = attempt(act);
  if (!done.ok) dependencies.warn(`release: ${rowOf(request)}: could not ${what} (${firstLine(done.error)}).`);
}

/**
 * STOP A CLOSED ROW'S INSTANCE MID-TURN, with Escape and NO PROMPT -- a prompt is a wake that re-reads the instance's whole context and the
 * instance has nothing left to do. The workspace is NOT closed here: once the turn stops, the instance holds no open row and `spareDecision` ends it as it ends
 * any finished one, so this adds no second way to end an instance. `kept` when nothing was asked of it (an order without `interrupt`, or a seat that is not a
 * spare), `interrupted` when the stop was sent, `failed` when herdr refused -- and that is NOT a release, retried next tick with nothing changed.
 * @param request the release request
 * @param dependencies the host's facts and seams for a release
 */
function interruptHolder(request: ReleaseRequest, dependencies: ReleaseDependencies): "interrupted" | "kept" | "failed" {
  if (request.interrupt !== true || !dependencies.isSpare(request.session)) return "kept";
  return sendInterrupt({ request, dependencies });
}

function sendInterrupt({ request, dependencies }: ReleaseStep): "interrupted" | "failed" {
  try {
    dependencies.run(["--session", "org", "agent", "send-keys", herdrAgentName(request.session), "esc"]);
    return "interrupted";
  } catch (error) {
    dependencies.warn(`release: "${request.session}" could not be interrupted (${firstLine(error)}) -- retried next tick.`);
    return "failed";
  }
}

/**
 * End the holder's workspace, for a SPARE only: `closed`, `absent` (nothing to close: the instance is already gone), or `failed`
 * (`workspace close` takes an id and two workspaces under one label must never be closed by guessing). A standing seat is never ended:
 * only its claim is released.
 * @param session the holder's session label
 * @param dependencies the host's facts and seams for a release
 */
function closeHolder(session: string, dependencies: ReleaseDependencies): "closed" | "absent" | "failed" | "kept" {
  if (!dependencies.isSpare(session)) return "kept";
  if (dependencies.agents.every((a) => a.label !== session)) return "absent";
  const id = workspaceIdOf(dependencies.run, session);
  if (id === null) return "failed";
  return closeWorkspaceOf({ session, id, dependencies });
}

function closeWorkspaceOf({ session, id, dependencies }: CloseWorkspaceInput): "closed" | "failed" {
  try {
    dependencies.run(["--session", "org", "workspace", "close", id]);
    return "closed";
  } catch (error) {
    dependencies.warn(`release: "${session}" (${id}) could not be closed (${firstLine(error)}) -- retried next tick.`);
    return "failed";
  }
}

/**
 * WHAT A RELEASE DOES WITH THE HOLDER'S TREE, decided from a FRESH read of it (never the gate's, which is a tick old).
 *
 * The tree is KEPT when it exists and holds anything: work that exists nowhere else (dirty or unpushed), or a branch already on `origin`
 * (a pushed branch with no PR is what the respawn's claim would otherwise refuse over). A tree with nothing in it and nothing
 * pushed is not kept -- there is nothing to lose, and leaving an empty one would only refuse the respawn's own claim.
 *
 * A BLOCKED or MERGED release is REFUSED when the holder now holds work: those two are decided on "the holder holds nothing", and it
 * may have started something since the gate looked. A STALLED release keeps whatever it finds -- unreadable included -- and so does a
 * GONE one: a session confirmed absent from herdr's own listing is not coming back to finish anything it holds, so there is no
 * "since the gate looked" to be fair to. A CLOSED one keeps what it finds too: the row is over, whatever the holder built is kept and not decided on.
 * `restored` is filled in AFTER the decline: whether `decline` put `ready` back.
 * @param request the release request
 * @param dependencies the host's facts and seams for a release
 * @param site the repository and primary checkout the release reads
 */
function releasePlan(request: ReleaseRequest, dependencies: ReleaseDependencies, site: ReleaseSite): ReleasePlan | ReleaseRefusal {
  const repository = site.primary;
  const holds = stillHolds(request, dependencies, site);
  if (holds !== true) return { refusal: holdsRefusal(request, holds) };
  const work = holderWorkAtRisk(dependencies.io, { worktree: request.worktree, branch: request.branch, repo: repository, ...mergedClaimOf(request) });
  const refusal = liveWorkRefusal(request, work);
  if (refusal !== null) return { refusal };
  const isOnOrigin = request.branch !== null
    && dependencies.io.git(repository, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${request.branch}`]).status === 0;
  const treeExists = request.worktree !== null && dependencies.io.exists(request.worktree);
  return { keep: treeExists && (work.state !== "none" || isOnOrigin), work, onOrigin: isOnOrigin };
}

function holdsRefusal(request: ReleaseRequest, holds: boolean | null): string {
  return holds === false ? `\`${SESSION_PREFIX}${request.session}\` is no longer on ${rowOf(request)} -- a stale order, nothing to release`
    : `could not read ${rowOf(request)}'s labels -- not released, retried next tick`;
}

function mergedClaimOf(request: ReleaseRequest): MergedClaimPart {
  const merged = request.why === "merged" && request.mergedPrRepoKey !== undefined
    ? { repoKey: request.mergedPrRepoKey, head: request.mergedPrHead, claimant: { row: request.row, branch: request.branch, session: request.session } } : undefined;
  return merged === undefined ? {} : { merged };
}

function liveWorkRefusal(request: ReleaseRequest, work: ReturnType<typeof workAtRisk>): string | null {
  const isLiveRequest = request.why !== "stalled" && request.why !== "gone" && request.why !== "closed" && work.state !== "none";
  if (!isLiveRequest) return null;
  return `the holder now holds work (${work.state}: ${work.dirty} dirty, ${work.unpushed} unpushed${work.why === undefined ? "" : `; ${work.why}`}) -- not released`;
}

/**
 * Does the row STILL carry the holder's `session:` label? `null` when it cannot be read. ASKED BEFORE THE WORKSPACE IS CLOSED: a closed workspace is
 * looked up by LABEL, and an address is reused (a counter-named spare, freed and started again for another row), so an order that outlived its claim
 * -- a decline that failed after the close, retried next tick -- must not end whatever now runs under that name.
 * THE ROW IS READ IN ITS OWN TRACKER'S REPOSITORY: another tracker's `#747` is not the home tracker's, which carries no such label.
 * @param request the release request
 * @param dependencies the host's facts and seams for a release
 * @param site the repository the row is read in
 */
function stillHolds(request: ReleaseRequest, dependencies: ReleaseDependencies, site: ReleaseSite): boolean | null {
  try {
    const labels = rows().labelNamesOfRow({ repo: site.repo, number: request.row, run: dependencies.gh });
    return Array.isArray(labels) && labels.includes(`${SESSION_PREFIX}${request.session}`);
  } catch {
    return null;
  }
}

/**
 * WHERE A RELEASE READS, COMMENTS AND DECLINES: the home tracker's repository and the primary checkout, or -- for a request carrying a tracker key --
 * the repository the project declares for that key and the host's clone of it. A key the project does not declare, or a clone the host does not give, is a
 * REFUSAL and never the home ones: the home tracker's row of the same number would be read, commented on and declined in its place.
 * @param request the release request
 * @param dependencies the host's facts and seams for a release
 */
function releaseSite(request: ReleaseRequest, dependencies: ReleaseDependencies): ReleaseSite | ReleaseRefusal {
  const key = trackerKeyOf(request);
  if (key === "") return { repo: REPO, primary: dependencies.host.primary };
  const repository = (dependencies.trackerRepo ?? trackerRepositoryOf)(key);
  if (repository === null) return { refusal: `the project declares no tracker \`${key}\`` };
  const clone = (dependencies.cloneOf ?? keyedClone)(key);
  if ("refusal" in clone) return { refusal: `no clone of tracker \`${key}\` to read its tree in (${clone.refusal})` };
  return { repo: repository, primary: clone.clone };
}

export function readKeptClaims(path: string): Record<string, KeptClaim> {
  return (readJsonObject(path) as Record<string, KeptClaim>);
}

export function writeKeptClaims(path: string, kept: Record<string, KeptClaim>) {
  writeJsonObject(path, kept);
}
