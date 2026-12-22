/**
 * Split out of `src/wake/ci-class-and-spares.ts` so every part stays within 500 lines (max-lines burndown, module 29 declarations).,Moved: RESTART_ACT_HORIZON_MS, ReleaseRequest, ReleaseSite, assistantTimesIn, assistantTimestamps, closeHolder, declineArgs, exitCannotAsk, instancesNow, interruptHolder, keptClaimsPath, memoised, notInThePool, noteGoneSeat, performClaimReleases, performRelease, performReleases, pruneGoneKeptClaims, readKeptClaims, recordReleaseCycle, releaseComment, releaseHeadline, releasePlan, releaseSite, rowOf, settleRelease, stillHolds, trackerKeyOf, writeKeptClaims. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { ANSWER_PREFIX } from "../waiting-condition.ts";
import { REPO } from "../project-identity.ts";
import { SESSION_PREFIX, READY_LABEL } from "../project-vocabulary.ts";
import {
  holderWorkAtRisk, workAtRisk, gitRun, KEPT_CLAIMS_FILE, readJsonObject,
} from "../claim-stall/stall-causes-and-claim-readings.ts";
import {
  pathExists, statMtime, writeJsonObject, mergedPrMention, openPrMentions,
} from "../claim-stall.ts";
import { firstLine, herdrAgentName } from "../herdr-agents.ts";
import {
  EXIT, SESSION_ID, guardedGh, rowMention, transcriptOf, type SpareInstance,
} from "./exit-and-limits.ts";
import {
  CLAIM_LANDED, ROW_CLAIM, defaultExec, keyedClone, launchWorktree, settleGoneKept, type Exec,
  type KeptClaim, verdictLine,
} from "./release-line-and-seats.ts";
import {
  PRIMARY_CHECKOUT, backlogReport, handoffBacklog, trackerRepositoryOf,
} from "./fyi-queue.ts";
import { spawnEnvironment } from "./pull-request-spawn-orders.ts";
import { readHandoffs } from "./seat-reset.ts";
import { isSpareRole } from "./merge-queue-wait.ts";
import { appendSpareCycle, readSpareRegistry } from "./fyi-delivery-and-limits.ts";
import { sparePathsFrom } from "./session-endings.ts";
import { rows } from "../plugins/rows.ts";
import { attempt } from "../lib/attempt.ts";
import { defaultRun } from "../reviewer-gate-sync.ts";
import { workspaceIdOf } from "./ci-class-and-spares-m1.ts";
import type { ReleaseDeps } from "./ci-class-and-spares-m1.ts";

/**
 * Every kept record whose tree is gone, dropped (#2864): the claim only reads the record of the row it is claiming, so a record for a row nobody
 * offers would stay for ever, and the file's own claim -- every record names a tree that exists -- would stay false. A record whose tree exists is
 * never touched. One line per record dropped, so the tick says it ONCE (the record is gone after it).
 */
export function pruneGoneKeptClaims(keptPath: string, { exists = existsSync, exec = defaultExec, primary = PRIMARY_CHECKOUT, env = spawnEnvironment() }: { exists?: (path: string) => boolean; exec?: Exec; primary?: string; env?: Record<string, string>; } = {}): string[] {
  const lines = [];
  for (const [row, record] of Object.entries(readKeptClaims(keptPath))) {
    const { note } = settleGoneKept(record, { exists, exec, primary, env, forget: () => {
      const all = readKeptClaims(keptPath);
      delete all[row];
      writeKeptClaims(keptPath, all);
    } });
    if (note !== null) lines.push(`${note} (#${row})`);
  }
  return lines;
}

export type ReleaseRequest = import("../claim-stall.ts").ReleaseRequest;

/** Where a release's row and its tree are: `repo` is the repository the row's number is in, `primary` the checkout its branch and launch worktree are of. */
type ReleaseSite = { repo: string, primary: string };

/**
 * How old a restart may be and still be an outage to recover from. NOT MEASURED, and said so: a day is long enough that a tick which was
 * down over a restart still acts, and short enough that the first tick after this ships does not re-send a week-old order.
 */
export const RESTART_ACT_HORIZON_MS = 24 * 60 * 60 * 1000;

/**
 * The timestamps (ms) of every assistant entry in a session's TRANSCRIPT, or `null` for anything that cannot be established (no session id,
 * no transcript, an unreadable file). The transcript records every assistant turn and every tool call the session makes, so it is a SUPERSET
 * of the moves done-when 11 lists: a commit, a push, a pull request, a row comment and a label change are each a tool call that lands in it.
 */
export function assistantTimestamps(label: string, { run = defaultRun, home = homedir(), read = readFileSync }: { run?: (args: string[]) => string; home?: string; read?: typeof readFileSync; } = {}): number[] | null {
  try {
    const id = String(JSON.parse(run(["--session", "org", "agent", "get", herdrAgentName(label)]))?.result?.agent?.agent_session?.value ?? "");
    const path = SESSION_ID.test(id) ? transcriptOf(id, home) : null;
    return path === null ? null : assistantTimesIn(String(read(path, "utf8")));
  } catch {
    return null;
  }
}

/** @param transcript the JSONL text */
function assistantTimesIn(transcript: string): number[] {
  const times = [];
  for (const line of transcript.split("\n")) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry?.type === "assistant" && entry.isSidechain !== true) times.push(Date.parse(entry.timestamp));
  }
  return times;
}

/**
 * The registry the router reads this tick. One that cannot be READ is treated as empty and SAID -- the labels are still
 * asked, so a spare holding a row is still skipped -- rather than stopping every delivery on a file (#2407).
 */
export function instancesNow(registryPath: string): Record<string, SpareInstance> {
  try {
    return readSpareRegistry(registryPath);
  } catch (err) {
    process.stderr.write(`wake: could not read the spare registry (${firstLine(err)}) -- routing on the row labels alone.\n`);
    return {};
  }
}

/**
 * The tick's exit when herdr does not answer: the backlog, unclassified (nothing is known about any target), then
 * `CANNOT ASK`. THIS IS BEFORE ANY ORDER IS RESOLVED (#2459 done-when 6): a blip read as every session having
 * ended would drop the whole queue, so a tick that cannot ask classifies nothing and drops nothing.
 */
export function exitCannotAsk(gateOrders: number, handoffs: ReturnType<typeof readHandoffs>): never {
  for (const line of backlogReport(handoffBacklog(handoffs))) process.stderr.write(line);
  process.stderr.write(`CANNOT ASK: herdr did not answer, so the ${gateOrders} order(s) on stdin and `
    + `${handoffs.length} queued order(s) were NOT delivered and NOTHING was woken. This is not a quiet `
    + "org.\n");
  process.exit(EXIT.CANNOT_ASK);
}

/**
 * A lookup asked once per label for the length of a tick. `agent get` plus a transcript read is cheap, but a session
 * is asked about by the router, the delivery and the escalation, and the three must not disagree within one tick.
 */
export function memoised(ask: (label: string) => string | null): (label: string) => string | null {
  const answers: Map<string, string | null> = new Map();
  return (label) => {
    if (!answers.has(label)) answers.set(label, ask(label));
    return answers.get(label) ?? null;
  };
}

/**
 * The claim releases in this tick's orders, PERFORMED, and the orders that are left (#2470). A release is an order that carries a `release`: it
 * asks nobody anything, so it never reaches the ledger or `deliver`, and the gate emits it again next tick until the label is off. FIRST, before
 * anything is delivered, because it changes who holds which row and everything after reads that.
 *
 *
 *
 *
 * @returns the orders that remain, one line per release that did not land, and the seats
 *   whose workspace a release closed (#3568): herdr's listing was read BEFORE this, so it still shows them, and an order sent to one is refused `agent_not_found`
 */
export function performReleases<Order extends { causeKey: string, release?: import("../claim-stall.ts").ReleaseRequest }>(orders: Order[], agents: { label: string; status: string; }[], { ledgerPath, hostLayout }: { ledgerPath: string; hostLayout: { worktreesDir: string; primary: string; }; }): { orders: Order[]; failed: string[]; goneSeats: Map<string, string>; } {
  const requests = orders.flatMap((o) => (o.release === undefined ? [] : [o.release]));
  const goneSeats: Map<string, string> = new Map();
  const lines = performClaimReleases(requests, agents, { ledgerPath, host: hostLayout, goneSeats });
  for (const line of lines) process.stdout.write(`${line}\n`);
  // A RELEASE THAT DID NOT LAND IS NOT QUIET: it is retried next tick (the gate emits it again), and the tick says so with the same exit an
  // undelivered order gets, so a release that fails EVERY tick is a repeating line in the journal and an ATTENTION exit, never a silence.
  const failed = lines.filter((line) => line.startsWith("NOT RELEASED")).map((line) => `claim release not done -- ${line.slice("NOT RELEASED ".length)}`);
  return { orders: orders.filter((o) => o.release === undefined), failed, goneSeats };
}

/**
 * The tick's releases, performed with the real host: `herdr`, `node row-claim`, `gh`, `git`. NEVER THROWS -- a release that cannot run is a
 * line on stderr naming what to look at, and the gate emits the order again next tick. Returns one line per release for the tick log.
 *
 *
 *
 *   `goneSeats` (#3568) is told every seat whose workspace a release closed, which is how the tick knows not to send it an order
 */
export function performClaimReleases(requests: ReleaseRequest[], agents: { label: string; status: string; }[], { ledgerPath, host, now = Date.now(), goneSeats }: { ledgerPath: string; host: { worktreesDir: string; primary: string; }; now?: number; goneSeats?: Map<string, string>; }): string[] {
  const lines: string[] = [];
  const paths = sparePathsFrom(ledgerPath);
  const keptPath = keptClaimsPath(ledgerPath);
  for (const request of requests) {
    try {
      const result = performRelease(request, { run: defaultRun, exec: defaultExec, io: { git: gitRun, exists: pathExists, mtime: statMtime },
        now, agents, isSpare: (label) => isSpareRole(label), host: { ...host, exists: existsSync }, env: spawnEnvironment(),
        gh: guardedGh, warn: (line) => { process.stderr.write(`${line}\n`); },
        cycle: (cycle) => appendSpareCycle(paths.cycles, cycle),
        dropInstance: (role) => {
          const registry = readSpareRegistry(paths.registry);
          const gone = registry[role];
          delete registry[role];
          writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
          return gone;
        },
        keepInstance: (role, row) => {
          const registry = readSpareRegistry(paths.registry);
          const before = registry[role] ?? { spawnedAt: now, rows: [] };
          registry[role] = { spawnedAt: before.spawnedAt, rows: [...new Set([...before.rows, row])] };
          writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
          return registry[role];
        },
        remember: (row, kept) => {
          const all = readKeptClaims(keptPath);
          if (kept === null) delete all[row]; else all[row] = kept;
          writeKeptClaims(keptPath, all);
        } });
      noteGoneSeat(goneSeats, request, result.gone);
      lines.push(`${result.released ? "RELEASED" : "NOT RELEASED"} ${result.why}`);
    } catch (err) {
      lines.push(`NOT RELEASED #${request.row}: release FAILED (${firstLine(err)})`);
    }
  }
  return lines;
}

export function readKeptClaims(path: string): Record<string, KeptClaim> {
  return (readJsonObject(path) as Record<string, KeptClaim>);
}

export function writeKeptClaims(path: string, kept: Record<string, KeptClaim>) {
  writeJsonObject(path, kept);
}

function noteGoneSeat(goneSeats: Map<string, string> | undefined, request: ReleaseRequest, gone: boolean | undefined): void {
  if (gone === true) goneSeats?.set(request.session, `its workspace was closed by the release of #${request.row}`);
}

/** Where the kept-worktree records live: beside the wake ledger, with the org's other state. */
export function keptClaimsPath(ledgerPath: string) {
  return `${dirname(ledgerPath)}/${KEPT_CLAIMS_FILE}`;
}

/**
 * PERFORM ONE RELEASE (a CLOSED row's, #3535, interrupts a working instance and leaves its workspace for `spareDecision`). Refuses BEFORE any write when the fresh read of the holder's tree disagrees with the gate's (blocked and merged
 * only); ends a spare's workspace FIRST -- so nothing it does can race the read -- then takes the claim back with `row-claim decline`, run
 * AS THE HOLDER (decline releases only its own session's claim) from the holder's launch worktree; then comments, records and cleans.
 *
 * A REQUEST OF ANOTHER TRACKER'S ROW (`tracker`, agent-org#834) does all of it THERE: the row is read and commented on in that tracker's repository, the decline
 * carries `--tracker=<key>`, and the tree is read and the launch worktree made in the host's clone of it ({@link releaseSite}). A tracker that cannot be read is
 * `null` to {@link stillHolds} -- never "no longer held" -- and nothing is changed.
 *
 * ORDER IS RECOVERABLE AT EVERY STEP. A workspace that will not close aborts with nothing changed; a decline that fails after the close
 * leaves a claimed row and no process, which the gate emits again next tick (the stall persists) and this finds `absent`, so the retry
 * closes nothing and declines. The cycle line is written LAST, once, only when the claim actually came off.
 *
 * #2748 (reviewer-2754's second verdict): `--predecessor-gone` rides on the decline ONLY when `closeHolder` actually closed the
 * workspace or found it already absent -- never for `"kept"` (#2470 (6)'s standing engineer, whose process is deliberately left
 * running). A stalled release that never confirmed death must not let a later same-session claim adopt a tree still in use.
 *
 *
 * @returns `gone` (#3568) is true when THIS release closed the holder's workspace: from then on the
 *   seat is not a place to send an order, and the tick that did it must not send one
 */
export function performRelease(request: ReleaseRequest, deps: ReleaseDeps): { released: boolean; why: string; gone?: boolean; } {
  const site = releaseSite(request, deps);
  if ("refusal" in site) return { released: false, why: `${rowOf(request)}: ${site.refusal} -- not released, retried next tick` };
  const plan = releasePlan(request, deps, site);
  if ("refusal" in plan) return { released: false, why: plan.refusal };
  const closed = request.why === "closed" ? interruptHolder(request, deps) : closeHolder(request.session, deps);
  if (closed === "failed") {
    return { released: false, why: `${request.session}${request.why === "closed" ? " could not be interrupted" : "'s workspace could not be closed"} -- nothing was changed` };
  }
  const confirmedGone = closed === "closed" || closed === "absent";
  const launch = launchWorktree(request.session, { exec: deps.exec, exists: deps.host.exists,
    worktreesDir: deps.host.worktreesDir, primary: site.primary });
  if ("refusal" in launch) return { released: false, why: `no launch worktree for ${request.session} (${launch.refusal})` };
  const ran = deps.exec("node", declineArgs(request, { keep: plan.keep, confirmedGone }), { cwd: launch.dir, env: deps.env });
  if (!(/^DECLINED/m.test(ran.output) && CLAIM_LANDED.includes(Number(ran.status)))) {
    return { released: false, why: `decline of ${rowOf(request)} as ${request.session} did not land (${verdictLine(ran.output)})` };
  }
  settleRelease(request, { ...plan, restored: new RegExp(`restored to \`${READY_LABEL}\``).test(ran.output) }, deps, site);
  recordReleaseCycle(request, deps, { kept: plan.keep });
  return { released: true, gone: closed === "closed", why: `${rowOf(request)} (${request.session}, ${request.why}): ${plan.keep
    ? `worktree KEPT at ${request.worktree}` : "nothing kept"}` };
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
 */
function recordReleaseCycle(request: ReleaseRequest, deps: ReleaseDeps, { kept }: { kept: boolean; }) {
  if (!deps.isSpare(request.session)) return;
  // A CLOSED ROW'S INSTANCE IS STILL RUNNING (#3535): its registry entry stays, with the row in it, so `spareDecision` ends it as a finished one (it holds no
  // open row) and not as one that "never claimed" -- a row closed within one tick of its claim was never seen held, so nothing else has recorded it.
  const instance = request.why === "closed" ? deps.keepInstance(request.session, request.row) : deps.dropInstance(request.session);
  const rows = [...new Set([...(instance?.rows ?? []), request.row])];
  deps.cycle({ role: request.session, row: request.row, at: deps.now, rows, clean: false, released: request.why,
    why: `claim on ${rowOf(request)} released (${request.why}); ${kept ? "worktree and unpushed work kept" : "nothing kept"}` });
}

/**
 * Everything after the label edit landed, each step alone in its own guard: a comment that cannot be posted, a record that cannot be
 * written and a branch that cannot be deleted are SAID and do not undo a release that has happened.
 */
function settleRelease(request: ReleaseRequest, plan: { keep: boolean; work: ReturnType<typeof workAtRisk>; onOrigin: boolean; restored?: boolean; }, deps: ReleaseDeps, site: ReleaseSite) {
  const guarded = (what: string, act: () => void) => {
    const done = attempt(act);
    if (!done.ok) deps.warn(`release: ${rowOf(request)}: could not ${what} (${firstLine(done.error)}).`);
  };
  guarded("post the release comment", () => {
    rows().postRowComment({ repo: site.repo, row: request.row, body: releaseComment(request, plan), run: deps.gh });
  });
  // The kept-tree ledger is keyed by the FIRST tracker's row number (`spawnClaimer` neither reads nor writes it for a keyed row), so a keyed release writes
  // nothing to it: under the bare number it would be the record of a home row of the same number, and `null` would delete that row's.
  if (trackerKeyOf(request) === "") guarded("record the kept worktree", () => {
    deps.remember(request.row, plan.keep && request.worktree !== null && request.branch !== null
      ? { worktree: request.worktree, branch: request.branch, from: request.session, at: deps.now, why: request.why,
        dirty: plan.work.dirty, unpushed: plan.work.unpushed } : null);
  });
  // A TREE WITH NOTHING IN IT ALSO LEAVES AN EMPTY LOCAL BRANCH, which `decline` does not delete and the respawn's claim then refuses over
  // (`--branch=... ALREADY EXISTS locally`). `-d`, never `-D`: it refuses a branch that holds anything git cannot find elsewhere.
  if (!plan.keep && request.branch !== null) {
    guarded("delete the empty local branch", () => { deps.io.git(site.primary, ["branch", "-d", (request.branch as string)]); });
  }
}

/**
 * The comment a release leaves ON THE ROW: what happened, what was kept and where, and what happens next. The row is the state, and the
 * machine-readable half (labels, the claim record) is written by `decline`; this is the half a person reads.
 */
function releaseComment(request: ReleaseRequest, plan: { keep: boolean; work: ReturnType<typeof workAtRisk>; onOrigin: boolean; restored?: boolean; }): string {
  const kept = plan.keep
    ? `The worktree \`${request.worktree}\` on \`${request.branch}\` was KEPT with everything in it (${plan.work.dirty} changed file(s), `
      + `${plan.work.unpushed} commit(s) not on any remote): the next instance for this row starts in it and continues, and nothing was removed.`
    : "Nothing was left on this host worth keeping, so no worktree was kept.";
  const next = request.why === "closed"
    ? "The row is CLOSED, so it is NOT back in the pool and nothing was restored; a per-row instance holding no open row is ended by the gate once it is between turns."
    : request.why === "merged"
    ? `\`${ANSWER_PREFIX}${request.answer}\` is set: whether the row is finished, or needs re-scoping, is theirs to rule. If more work is needed a fresh \`worker-<row>\` is started.`
    : plan.restored === false ? notInThePool(request)
      : plan.onOrigin
      ? "The row is back in the pool, BUT its branch is on `origin` with no pull request, so #2031's `row-branch-unshipped` holds it for `product-manager` "
        + "to read first (open the PR, delete the branch, or rename it); the kept worktree waits, and the respawn adopts it once the row is offered."
      : request.why === "wait"
      ? "The row is back in the pool with its wait field still on it: the gate offers it again once the wait clears, so no engineer slot is held meanwhile."
      : "The row is back in the pool, and a fresh instance takes it.";
  return `**Claim released by the gate (#2470).** \`${request.session}\` held this row, and ${releaseHeadline(request)}. ${kept} ${next}`;
}

/**
 * Why a released row did NOT go back to the pool. A row released with an open pull request (#3048, a GONE holder) was `ready` before the
 * claim and is held on purpose, so it must not be told it was never `ready`: `answer:product-manager` is set, and the PR and the kept worktree stay.
 */
function notInThePool(request: ReleaseRequest): string {
  if ((request.openPrs ?? []).length === 0) {
    return `The row was NOT \`${READY_LABEL}\` before it was claimed, so it is NOT back in the pool: \`product-manager\` promotes it again when it should be taken.`;
  }
  return `${openPrMentions(request)} is OPEN and carries the work, so the row is NOT back in the pool (a fresh instance would build it beside that pull request): `
    + `\`${ANSWER_PREFIX}${request.answer}\` is set, and \`${request.answer}\` reads the pull request and rules -- adopt it (a fresh \`worker-<row>\` is `
    + "started on the existing branch) or close it and re-promote the row.";
}

/** @returns the sentence the release comment opens with */
function releaseHeadline(request: ReleaseRequest): string {
  if (request.why === "merged") return `${mergedPrMention(request)} MERGED and this row stayed open, so the work landed and the holder has nothing left on it`;
  if (request.why === "blocked") {
    return `this row carries an open \`blockedBy\` edge on ${(request.edges ?? []).map((n) => `#${n}`).join(", ")} and the holder holds nothing built`;
  }
  if (request.why === "wait") {
    return `this row's only remaining step is a wait the holder cannot finish through (${request.waiting ?? "a declared wait"}, #4637) and the holder holds nothing built`;
  }
  if (request.why === "closed") {
    return `this row was CLOSED while it still carried the claim${request.interrupt === true ? `, and \`${request.session}\` was mid-turn on it, so its turn was interrupted (#3535)` : " (#3535)"}`;
  }
  if (request.why === "gone") return `\`${request.session}\` no longer exists in herdr's own workspace listing (#2747), not merely quiet`;
  // agent-org#743: a stall released after its nudges went unanswered says how many, and that the pull request stays as it is (the order carries the count)
  if (request.why === "stalled" && request.nudges !== undefined) {
    return `${request.nudges} ${request.nudges === 1 ? "nudge" : "nudges"} went unanswered (the branch gained no commit and no head moved after any of them), and the pull request is left open as it is`;
  }
  return `nothing on this row moved for ${request.idleMinutes} minutes (no commit, push, pull request, changed file or row comment) and the nudge was not answered`;
}

/**
 * #3535: STOP A CLOSED ROW'S INSTANCE MID-TURN, with Escape and NO PROMPT -- a prompt is a wake that re-reads the instance's whole context (#3452) and the
 * instance has nothing left to do. The workspace is NOT closed here: once the turn stops, the instance holds no open row and `spareDecision` ends it as it ends
 * any finished one, so this adds no second way to end an instance. `kept` when nothing was asked of it (an order without `interrupt`, or a seat that is not a
 * spare), `interrupted` when the stop was sent, `failed` when herdr refused -- and that is NOT a release, retried next tick with nothing changed.
 */
function interruptHolder(request: ReleaseRequest, deps: ReleaseDeps): "interrupted" | "kept" | "failed" {
  if (request.interrupt !== true || !deps.isSpare(request.session)) return "kept";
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
 */
function closeHolder(session: string, deps: ReleaseDeps): "closed" | "absent" | "failed" | "kept" {
  if (!deps.isSpare(session)) return "kept";
  if (!deps.agents.some((a) => a.label === session)) return "absent";
  const id = workspaceIdOf(deps.run, session);
  if (id === null) return "failed";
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
 * (a pushed branch with no PR is what the respawn's claim would otherwise refuse over, #2014). A tree with nothing in it and nothing
 * pushed is not kept -- there is nothing to lose, and leaving an empty one would only refuse the respawn's own claim.
 *
 * A BLOCKED or MERGED release is REFUSED when the holder now holds work: those two are decided on "the holder holds nothing", and it
 * may have started something since the gate looked. A STALLED release keeps whatever it finds -- unreadable included -- and so does a
 * GONE one (#2747): a session confirmed absent from herdr's own listing is not coming back to finish anything it holds, so there is no
 * "since the gate looked" to be fair to. A CLOSED one (#3535) keeps what it finds too: the row is over, whatever the holder built is kept and not decided on.
 *
 *
 *
 *   `restored` is filled in AFTER the decline: whether `decline` put `ready` back (it does only for a row that was `ready` before the claim)
 */
function releasePlan(request: ReleaseRequest, deps: ReleaseDeps, site: ReleaseSite): { keep: boolean; work: ReturnType<typeof workAtRisk>; onOrigin: boolean; restored?: boolean; } | { refusal: string; } {
  const repo = site.primary;
  const holds = stillHolds(request, deps, site);
  if (holds !== true) {
    return { refusal: holds === false ? `\`${SESSION_PREFIX}${request.session}\` is no longer on ${rowOf(request)} -- a stale order, nothing to release`
      : `could not read ${rowOf(request)}'s labels -- not released, retried next tick` };
  }
  // THE SAME PREDICATE THE GATE READ (#3453): a merged release whose pull request is in another repository also reads THAT clone's worktrees on the holder's branches.
  const merged = request.why === "merged" && request.mergedPrRepoKey !== undefined
    ? { repoKey: request.mergedPrRepoKey, head: request.mergedPrHead, claimant: { row: request.row, branch: request.branch, session: request.session } } : undefined;
  const work = holderWorkAtRisk(deps.io, { worktree: request.worktree, branch: request.branch, repo, ...(merged === undefined ? {} : { merged }) });
  const isLiveRequest = request.why !== "stalled" && request.why !== "gone" && request.why !== "closed" && work.state !== "none";
  if (isLiveRequest) {
    return { refusal: `the holder now holds work (${work.state}: ${work.dirty} dirty, ${work.unpushed} unpushed${work.why === undefined ? "" : `; ${work.why}`}) -- not released` };
  }
  const onOrigin = request.branch !== null
    && deps.io.git(repo, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${request.branch}`]).status === 0;
  const treeExists = request.worktree !== null && deps.io.exists(request.worktree);
  return { keep: treeExists && (work.state !== "none" || onOrigin), work, onOrigin };
}

/** `#747` for the home tracker's row and `agent-org#747` for another's, the spelling a refusal and a line in the journal use for it. */
function rowOf(request: ReleaseRequest): string {
  return rowMention({ key: trackerKeyOf(request), number: request.row });
}

/**
 * Does the row STILL carry the holder's `session:` label? `null` when it cannot be read. ASKED BEFORE THE WORKSPACE IS CLOSED: a closed workspace is
 * looked up by LABEL, and an address is reused (a counter-named spare, freed and started again for another row), so an order that outlived its claim
 * -- a decline that failed after the close, retried next tick -- must not end whatever now runs under that name.
 *
 * THE ROW IS READ IN ITS OWN TRACKER'S REPOSITORY (agent-org#834, `site.repo`): another tracker's `#747` is not the home tracker's, which carries no such label.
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
 * WHERE A RELEASE READS, COMMENTS AND DECLINES (agent-org#834): the home tracker's repository and the primary checkout, or -- for a request carrying a tracker key --
 * the repository the project declares for that key and the host's clone of it. A key the project does not declare, or a clone the host does not give, is a
 * REFUSAL and never the home ones: the home tracker's row of the same number would be read, commented on and declined in its place.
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

/** The tracker key of the request's row: the empty key is the home tracker's, whether `tracker` is absent or empty. */
function trackerKeyOf(request: ReleaseRequest): string {
  return request.tracker ?? "";
}
