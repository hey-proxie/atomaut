/**
 * The tick's claim releases: performs each release the gate orders (declines the claim, closes a spare's workspace, comments on the row, keeps a tree that holds work).
 */
import { writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { REPO } from "../../project/project-identity.ts";
import { SESSION_PREFIX, READY_LABEL } from "../../project/project-vocabulary.ts";
import { holderWorkAtRisk, workAtRisk, gitRun, KEPT_CLAIMS_FILE, readJsonObject } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { pathExists, statMtime, writeJsonObject } from "../../claims/claim-stall.ts";
import { firstLine, herdrAgentName } from "../../agents/herdr-agents.ts";
import { guardedGh, rowMention } from "../exit-and-limits.ts";
import type { SpareInstance } from "../exit-and-limits.types.ts";
import { CLAIM_LANDED, ROW_CLAIM, defaultExec, type Exec } from "../release-line-and-seats/claim-spawner.ts";
import { type KeptClaim, keyedClone } from "../release-line-and-seats/kept-trees-and-claim-target.ts";
import { launchWorktree, verdictLine } from "../release-line-and-seats/claim-launch-and-release.ts";
import { trackerRepositoryOf } from "../fyi-queue.ts";
import { spawnEnvironment } from "../pull-request-spawn-orders.ts";
import { isSpareRole } from "../merge-queue-wait.ts";
import { appendSpareCycle, readSpareRegistry } from "../fyi-delivery-and-limits.ts";
import type { SpareCycle } from "../fyi-delivery-and-limits.types.ts";
import { sparePathsFrom } from "../session-endings.ts";
import { rows } from "../../plugins/rows.ts";
import { attempt } from "../../lib/attempt.ts";
import { defaultRun } from "../../reviewer/reviewer-gate-sync.ts";
import { workspaceIdOf } from "./spare-teardown.ts";
import { releaseComment } from "./release-row-comments.ts";

/**
 * Everything a release needs from the host, every one a seam so the whole of it is tested without one.
 * `trackerRepo` and `cloneOf` are seams for a keyed request: the repository a tracker key declares, and the host's clone of it, defaulting to the live declaration and `host.json`.
 */
export type ReleaseDeps = { run: (args: string[]) => string, exec: Exec, io: import("../../claim-stall/stall-causes-and-claim-readings.ts").HostReads, now: number, agents: { label: string, status: string }[], isSpare: (label: string) => boolean, host: { worktreesDir: string, primary: string, exists: (path: string) => boolean }, env: Record<string, string>, gh: (args: string[]) => string, warn: (line: string) => void, cycle: (cycle: SpareCycle) => void, dropInstance: (role: string) => SpareInstance | undefined, keepInstance: (role: string, row: number) => SpareInstance, remember: (row: number, kept: KeptClaim | null) => void,
  trackerRepo?: (key: string) => string | null, cloneOf?: (key: string) => { clone: string } | { refusal: string }, };

export type ReleaseRequest = import("../../claims/claim-stall.ts").ReleaseRequest;

/** Where a release's row and its tree are: `repo` is the repository the row's number is in, `primary` the checkout its branch and launch worktree are of. */
type ReleaseSite = { repo: string, primary: string };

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
 * @param given.hostLayout.worktreesDir the directory the worktrees are made in
 * @param given.hostLayout.primary the primary checkout
 * @returns the orders that remain, one line per release that did not land, and the seats
 *   whose workspace a release closed: herdr's listing was read BEFORE this, so it still shows them, and an order sent to one is refused `agent_not_found`
 */
export function performReleases<Order extends { causeKey: string, release?: import("../../claims/claim-stall.ts").ReleaseRequest }>(orders: Order[], agents: { label: string; status: string; }[], { ledgerPath, hostLayout }: { ledgerPath: string; hostLayout: { worktreesDir: string; primary: string; }; }): { orders: Order[]; failed: string[]; goneSeats: Map<string, string>; } {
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
 * @param given.host.worktreesDir the directory the worktrees are made in
 * @param given.host.primary the primary checkout
 * @param given.now the clock, `Date.now()` unless given
 * @param given.goneSeats the seats whose workspace a release closed, keyed by session
 */
export function performClaimReleases(requests: ReleaseRequest[], agents: { label: string; status: string; }[], { ledgerPath, host, now = Date.now(), goneSeats }: { ledgerPath: string; host: { worktreesDir: string; primary: string; }; now?: number; goneSeats?: Map<string, string>; }): string[] {
  const lines: string[] = [];
  const paths = sparePathsFrom(ledgerPath);
  const keptPath = keptClaimsPath(ledgerPath);
  for (const request of requests) {
    lines.push(releaseLineOf({ request, agents, host, now, goneSeats, paths, keptPath }));
  }
  return lines;
}

function releaseLineOf(args: Parameters<typeof performedLine>[0]): string {
  try {
    return performedLine(args);
  } catch (err) {
    return `NOT RELEASED #${args.request.row}: release FAILED (${firstLine(err)})`;
  }
}

function performedLine({ request, agents, host, now, goneSeats, paths, keptPath }: { request: ReleaseRequest; agents: { label: string; status: string; }[]; host: { worktreesDir: string; primary: string; }; now: number; goneSeats: Map<string, string> | undefined; paths: ReturnType<typeof sparePathsFrom>; keptPath: string; }): string {
  const result = performRelease(request, releaseDepsOf({ agents, host, now, paths, keptPath }));
  noteGoneSeat(goneSeats, request, result.gone);
  return `${result.released ? "RELEASED" : "NOT RELEASED"} ${result.why}`;
}

function releaseDepsOf({ agents, host, now, paths, keptPath }: { agents: { label: string; status: string; }[]; host: { worktreesDir: string; primary: string; }; now: number; paths: ReturnType<typeof sparePathsFrom>; keptPath: string; }): ReleaseDeps {
  return { ...releaseRunnersOf(), ...releaseHostOf({ agents, host, now }), ...releaseLedgersOf({ paths, keptPath, now }) };
}

function releaseRunnersOf(): Pick<ReleaseDeps, "run" | "exec" | "io" | "isSpare" | "env" | "gh"> {
  return {
    run: defaultRun,
    exec: defaultExec,
    io: { git: gitRun, exists: pathExists, mtime: statMtime },
    isSpare: (label) => isSpareRole(label),
    env: spawnEnvironment(),
    gh: guardedGh,
  };
}

function releaseHostOf({ agents, host, now }: { agents: { label: string; status: string; }[]; host: { worktreesDir: string; primary: string; }; now: number; }): Pick<ReleaseDeps, "now" | "agents" | "host" | "warn"> {
  return {
    now,
    agents,
    host: { ...host, exists: existsSync },
    warn: (line) => {
      process.stderr.write(`${line}\n`);
    },
  };
}

function releaseLedgersOf({ paths, keptPath, now }: { paths: ReturnType<typeof sparePathsFrom>; keptPath: string; now: number; }): Pick<ReleaseDeps, "cycle" | "dropInstance" | "keepInstance" | "remember"> {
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

function keepInstanceIn(paths: ReturnType<typeof sparePathsFrom>, { role, row, now }: { role: string; row: number; now: number; }): SpareInstance {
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
 * @param deps the host's facts and seams for a release
 * @returns `gone` is true when this release closed the holder's workspace: from then on the
 *   seat is not a place to send an order, and the tick that did it must not send one
 */
export function performRelease(request: ReleaseRequest, deps: ReleaseDeps): { released: boolean; why: string; gone?: boolean; } {
  const site = releaseSite(request, deps);
  if ("refusal" in site) return { released: false, why: `${rowOf(request)}: ${site.refusal} -- not released, retried next tick` };
  const plan = releasePlan(request, deps, site);
  if ("refusal" in plan) return { released: false, why: plan.refusal };
  const closed = closeForRelease(request, deps);
  if (closed === "failed") return { released: false, why: closeRefusalOf(request) };
  const declined = declineAsHolder({ request, deps, site, keep: plan.keep, closed });
  if ("refused" in declined) return { released: false, why: declined.refused };
  const why = finishRelease({ request, deps, site, plan, output: declined.output });
  return { released: true, gone: closed === "closed", why };
}

function closeForRelease(request: ReleaseRequest, deps: ReleaseDeps): "interrupted" | "kept" | "failed" | "closed" | "absent" {
  return request.why === "closed" ? interruptHolder(request, deps) : closeHolder(request.session, deps);
}

function closeRefusalOf(request: ReleaseRequest): string {
  return `${request.session}${request.why === "closed" ? " could not be interrupted" : "'s workspace could not be closed"} -- nothing was changed`;
}

function declineAsHolder({ request, deps, site, keep, closed }: { request: ReleaseRequest; deps: ReleaseDeps; site: ReleaseSite; keep: boolean; closed: "interrupted" | "kept" | "failed" | "closed" | "absent"; }): { refused: string; } | { output: string; } {
  const launch = launchWorktree(request.session, { exec: deps.exec, exists: deps.host.exists,
    worktreesDir: deps.host.worktreesDir, primary: site.primary });
  if ("refusal" in launch) return { refused: `no launch worktree for ${request.session} (${launch.refusal})` };
  const confirmedGone = closed === "closed" || closed === "absent";
  const ran = deps.exec("node", declineArgs(request, { keep, confirmedGone }), { cwd: launch.dir, env: deps.env });
  if (!(/^DECLINED/m.test(ran.output) && CLAIM_LANDED.includes(Number(ran.status)))) {
    return { refused: `decline of ${rowOf(request)} as ${request.session} did not land (${verdictLine(ran.output)})` };
  }
  return { output: ran.output };
}

function finishRelease({ request, deps, site, plan, output }: { request: ReleaseRequest; deps: ReleaseDeps; site: ReleaseSite; plan: { keep: boolean; work: ReturnType<typeof workAtRisk>; onOrigin: boolean; }; output: string; }): string {
  settleRelease({ request, plan: { ...plan, restored: new RegExp(`restored to \`${READY_LABEL}\``).test(output) }, deps, site });
  recordReleaseCycle(request, deps, { kept: plan.keep });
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
function declineArgs(request: ReleaseRequest, hold: { keep: boolean; confirmedGone: boolean; }): string[] {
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
 * @param deps the host's facts and seams for a release
 * @param given the release's outcome
 * @param given.kept whether the worktree was kept
 */
function recordReleaseCycle(request: ReleaseRequest, deps: ReleaseDeps, { kept }: { kept: boolean; }) {
  if (!deps.isSpare(request.session)) return;
  const instance = request.why === "closed" ? deps.keepInstance(request.session, request.row) : deps.dropInstance(request.session);
  const rows = [...new Set([...(instance?.rows ?? []), request.row])];
  deps.cycle({ role: request.session, row: request.row, at: deps.now, rows, clean: false, released: request.why,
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
 * @param given.plan.keep whether the worktree is kept
 * @param given.plan.work the holder's work at risk, read fresh
 * @param given.plan.onOrigin whether the branch is on origin
 * @param given.plan.restored whether `decline` put `ready` back
 * @param given.deps the host's facts and seams for a release
 * @param given.site the repository and primary checkout the release reads
 */
function settleRelease({ request, plan, deps, site }: { request: ReleaseRequest; plan: { keep: boolean; work: ReturnType<typeof workAtRisk>; onOrigin: boolean; restored?: boolean; }; deps: ReleaseDeps; site: ReleaseSite; }) {
  guardedStep({ request, deps, what: "post the release comment", act: () => {
    rows().postRowComment({ repo: site.repo, row: request.row, body: releaseComment(request, plan), run: deps.gh });
  } });
  if (trackerKeyOf(request) === "") rememberKeptTree({ request, plan, deps });
  if (!plan.keep && request.branch !== null) deleteEmptyBranch({ request, deps, site });
}

function rememberKeptTree({ request, plan, deps }: { request: ReleaseRequest; plan: { keep: boolean; work: ReturnType<typeof workAtRisk>; }; deps: ReleaseDeps; }): void {
  guardedStep({ request, deps, what: "record the kept worktree", act: () => {
    deps.remember(request.row, keptRecordOf({ request, plan, now: deps.now }));
  } });
}

function keptRecordOf({ request, plan, now }: { request: ReleaseRequest; plan: { keep: boolean; work: ReturnType<typeof workAtRisk>; }; now: number; }): KeptClaim | null {
  return plan.keep && request.worktree !== null && request.branch !== null
    ? { worktree: request.worktree, branch: request.branch, from: request.session, at: now, why: request.why,
      dirty: plan.work.dirty, unpushed: plan.work.unpushed } : null;
}

function deleteEmptyBranch({ request, deps, site }: { request: ReleaseRequest; deps: ReleaseDeps; site: ReleaseSite; }): void {
  guardedStep({ request, deps, what: "delete the empty local branch", act: () => {
    deps.io.git(site.primary, ["branch", "-d", (request.branch as string)]);
  } });
}

function guardedStep({ request, deps, what, act }: { request: ReleaseRequest; deps: ReleaseDeps; what: string; act: () => void; }): void {
  const done = attempt(act);
  if (!done.ok) deps.warn(`release: ${rowOf(request)}: could not ${what} (${firstLine(done.error)}).`);
}

/**
 * STOP A CLOSED ROW'S INSTANCE MID-TURN, with Escape and NO PROMPT -- a prompt is a wake that re-reads the instance's whole context and the
 * instance has nothing left to do. The workspace is NOT closed here: once the turn stops, the instance holds no open row and `spareDecision` ends it as it ends
 * any finished one, so this adds no second way to end an instance. `kept` when nothing was asked of it (an order without `interrupt`, or a seat that is not a
 * spare), `interrupted` when the stop was sent, `failed` when herdr refused -- and that is NOT a release, retried next tick with nothing changed.
 * @param request the release request
 * @param deps the host's facts and seams for a release
 */
function interruptHolder(request: ReleaseRequest, deps: ReleaseDeps): "interrupted" | "kept" | "failed" {
  if (request.interrupt !== true || !deps.isSpare(request.session)) return "kept";
  return sendInterrupt({ request, deps });
}

function sendInterrupt({ request, deps }: { request: ReleaseRequest; deps: ReleaseDeps; }): "interrupted" | "failed" {
  try {
    deps.run(["--session", "org", "agent", "send-keys", herdrAgentName(request.session), "esc"]);
    return "interrupted";
  } catch (err) {
    deps.warn(`release: "${request.session}" could not be interrupted (${firstLine(err)}) -- retried next tick.`);
    return "failed";
  }
}

/**
 * End the holder's workspace, for a SPARE only: `closed`, `absent` (nothing to close: the instance is already gone), or `failed`
 * (`workspace close` takes an id and two workspaces under one label must never be closed by guessing). A standing seat is never ended:
 * only its claim is released.
 * @param session the holder's session label
 * @param deps the host's facts and seams for a release
 */
function closeHolder(session: string, deps: ReleaseDeps): "closed" | "absent" | "failed" | "kept" {
  if (!deps.isSpare(session)) return "kept";
  if (!deps.agents.some((a) => a.label === session)) return "absent";
  const id = workspaceIdOf(deps.run, session);
  if (id === null) return "failed";
  return closeWorkspaceOf({ session, id, deps });
}

function closeWorkspaceOf({ session, id, deps }: { session: string; id: string; deps: ReleaseDeps; }): "closed" | "failed" {
  try {
    deps.run(["--session", "org", "workspace", "close", id]);
    return "closed";
  } catch (err) {
    deps.warn(`release: "${session}" (${id}) could not be closed (${firstLine(err)}) -- retried next tick.`);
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
 * @param deps the host's facts and seams for a release
 * @param site the repository and primary checkout the release reads
 */
function releasePlan(request: ReleaseRequest, deps: ReleaseDeps, site: ReleaseSite): { keep: boolean; work: ReturnType<typeof workAtRisk>; onOrigin: boolean; restored?: boolean; } | { refusal: string; } {
  const repo = site.primary;
  const holds = stillHolds(request, deps, site);
  if (holds !== true) return { refusal: holdsRefusal(request, holds) };
  const work = holderWorkAtRisk(deps.io, { worktree: request.worktree, branch: request.branch, repo, ...mergedClaimOf(request) });
  const refusal = liveWorkRefusal(request, work);
  if (refusal !== null) return { refusal };
  const onOrigin = request.branch !== null
    && deps.io.git(repo, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${request.branch}`]).status === 0;
  const treeExists = request.worktree !== null && deps.io.exists(request.worktree);
  return { keep: treeExists && (work.state !== "none" || onOrigin), work, onOrigin };
}

function holdsRefusal(request: ReleaseRequest, holds: boolean | null): string {
  return holds === false ? `\`${SESSION_PREFIX}${request.session}\` is no longer on ${rowOf(request)} -- a stale order, nothing to release`
    : `could not read ${rowOf(request)}'s labels -- not released, retried next tick`;
}

function mergedClaimOf(request: ReleaseRequest): { merged?: { repoKey: string; head: string | undefined; claimant: { row: number; branch: string | null; session: string } } } {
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
 * @param deps the host's facts and seams for a release
 * @param site the repository the row is read in
 */
function stillHolds(request: ReleaseRequest, deps: ReleaseDeps, site: ReleaseSite): boolean | null {
  try {
    const labels = rows().labelNamesOfRow({ repo: site.repo, number: request.row, run: deps.gh });
    return Array.isArray(labels) && labels.some((name) => name === `${SESSION_PREFIX}${request.session}`);
  } catch {
    return null;
  }
}

/**
 * WHERE A RELEASE READS, COMMENTS AND DECLINES: the home tracker's repository and the primary checkout, or -- for a request carrying a tracker key --
 * the repository the project declares for that key and the host's clone of it. A key the project does not declare, or a clone the host does not give, is a
 * REFUSAL and never the home ones: the home tracker's row of the same number would be read, commented on and declined in its place.
 * @param request the release request
 * @param deps the host's facts and seams for a release
 */
function releaseSite(request: ReleaseRequest, deps: ReleaseDeps): ReleaseSite | { refusal: string } {
  const key = trackerKeyOf(request);
  if (key === "") return { repo: REPO, primary: deps.host.primary };
  const repo = (deps.trackerRepo ?? trackerRepositoryOf)(key);
  if (repo === null) return { refusal: `the project declares no tracker \`${key}\`` };
  const clone = (deps.cloneOf ?? keyedClone)(key);
  if ("refusal" in clone) return { refusal: `no clone of tracker \`${key}\` to read its tree in (${clone.refusal})` };
  return { repo, primary: clone.clone };
}

export function readKeptClaims(path: string): Record<string, KeptClaim> {
  return (readJsonObject(path) as Record<string, KeptClaim>);
}

export function writeKeptClaims(path: string, kept: Record<string, KeptClaim>) {
  writeJsonObject(path, kept);
}
