/**
 * Split out of `src/wake/ci-class-and-spares.ts` so every part stays within 500 lines (max-lines burndown, module 22 declarations).,Moved: ReleaseDeps, TeardownDeps, closeInstance, drainNow, endFinishedSpares, heldRowsOfSpare, heldRowsReadOncePerTick, readDeliveredHandoffs, readVerdict, repoRootOfSpare, resumePrompt, rowStateOf, sessionMoved, settleEndedOrders, settleGoneInstances, spareWorktrees, tearDownSpares, thrashEscalationPrompt, trackerOfSpare, withCiFailureClass, withReviewDepth, workspaceIdOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  classifyCiFailure, classLine, classNote, notesTheOrder, readCiFailure,
} from "../ci-failure-class.ts";
import { CI_RERUN_ON_5XX } from "../ci-rerun-on-5xx.ts";
import { depthLine, readDepthState, reviewDepth, type Depth } from "../review-depth.ts";
import { HOME_CHECKOUT } from "../project-config.ts";
import { SESSION_PREFIX } from "../project-vocabulary.ts";
import { readClaimedRows } from "../ticket-port/rows-by-label.ts";
import { lookupOtherHeldIssues } from "../row-claim/own-pr-health-rule.ts";
import { isPrimaryWorktree } from "../lib/primary-worktree.ts";
import {
  parseWorktreeList, isWorkingTreeClean, mergeStatus, detachedMergeStatus,
} from "../lib/worktree-git.ts";
import { worktreeOwner } from "../worktree-owner.ts";
import { familyMember } from "../arm-pr.ts";
import {
  INTERRUPTED_TEXT, INTERRUPTED_SETTLE_MS, THRASH_TEXT,
} from "../claim-stall/stall-causes-and-claim-readings.ts";
import { listingIsComplete, firstLine, herdrReason } from "../herdr-agents.ts";
import {
  defaultGh, redPullRequestOf, type Enrichable, type SpareInstance,
} from "./exit-and-limits.ts";
import {
  ENRICH_AHEAD, activeDrain, enrichDecisionDeps, keyedClone, refailNote, rerunRedOnServerError,
  type EnrichDeps, type Exec, type KeptClaim,
} from "./release-line-and-seats.ts";
import { orderPullRequestRef } from "./reviewer-tokens-and-checkouts.ts";
import { isAbsent, trackerRepositoryOf } from "./fyi-queue.ts";
import { declaresDecision, deliveredId, readHandoffs } from "./seat-reset.ts";
import {
  cycleVerdict, readTextOrNull, spareDecision, spareInstances, type SpareWorktree,
} from "./merge-queue-wait.ts";
import {
  absentInstanceCycle, appendSpareCycle, readSpareRegistry, type SpareCycle,
} from "./fyi-delivery-and-limits.ts";
import {
  endedSessionsAt, holderOf, resolveEndedHandoffs, sparePathsFrom,
} from "./session-endings.ts";
import { rows } from "../plugins/rows.ts";
import { isReviewerOrder } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";
import { codeRepositoryOf } from "../ticket-mode/reviewer-gate/repository-scopes.ts";
import { defaultRun, defaultGit } from "../reviewer-gate-sync.ts";
import { workspaceIdsOf } from "../ticket-mode/reviewer-gate/reviewer-workspaces.ts";

/**
 * `ci-failure-class` (#4632) for each settled-red order. The class and the route go in the journal line whoever chose; the ORDER's text gains them only when the PROVIDER chose, or when a rule
 * names a route a rerun cannot clear (#1524, `notesTheOrder`), so otherwise with no provider the order is the gate's, byte for byte. `read` and `classify` are seams for a test.
 */
export async function withCiFailureClass<T extends Enrichable>(orders: readonly T[], deps: EnrichDeps & { read?: typeof readCiFailure; classify?: typeof classifyCiFailure; now?: number; rerunFlags?: { readonly enabled: boolean } }): Promise<T[]> {
  const { gh = defaultGh, read = readCiFailure, classify = classifyCiFailure, now = Date.now(), rerunFlags = CI_RERUN_ON_5XX } = deps;
  const notes = new Map<string, string>();
  const reds = orders.filter((o) => redPullRequestOf(o) !== null);
  // The cap bounds what CLASSIFYING costs (a provider may be asked). A re-fail beyond it is not classified, but it is still told what failed: reading one log is not a provider call, and
  // an order that exists because a rerun did not clear it is half an order without the assertion (agent-org#1185).
  const beyondCap = reds.slice(ENRICH_AHEAD).filter((o) => redPullRequestOf(o)!.refail);
  await Promise.all(beyondCap.map(async (order) => {
    try {
      const named = refailNote(read(redPullRequestOf(order)!, gh, now)?.errorLines ?? []);
      if (named !== null) notes.set(order.causeKey, named);
    } catch (err) {
      process.stderr.write(`wake: could not read the log of ${order.causeKey} (${firstLine(err)}) -- the order as the gate wrote it.\n`);
    }
  }));
  await Promise.all(reds.slice(0, ENRICH_AHEAD).map(async (order) => {
    try {
      const red = redPullRequestOf(order)!;
      const failure = read(red, gh, now);
      if (failure === null) return;
      const rerunning = rerunRedOnServerError(red, failure, { gh, flags: rerunFlags, ledgerPath: deps.ledgerPath, now });
      if (rerunning?.rerun) {
        notes.set(order.causeKey, rerunning.note);
        return;
      }
      const decision = await classify(failure, enrichDecisionDeps(deps, order.causeKey));
      process.stderr.write(`wake: ${order.causeKey} ${classLine(decision)}\n`);
      // A same-head re-fail (agent-org#1185) is told WHAT failed whoever chose the class: the order exists because a rerun did not clear it, so "fix it" with nothing to read is half an order.
      const named = red.refail ? refailNote(failure.errorLines) : null;
      const note = [rerunning?.note ?? null, notesTheOrder(decision) ? classNote(decision) : null, named].filter((part): part is string => part !== null).join("\n\n");
      if (note !== "") notes.set(order.causeKey, note);
    } catch (err) {
      process.stderr.write(`wake: could not classify ${order.causeKey} (${firstLine(err)}) -- the order as the gate wrote it.\n`);
    }
  }));
  return orders.map((o) => (notes.has(o.causeKey) ? { ...o, prompt: `${o.prompt}\n\n${notes.get(o.causeKey)}` } : o));
}

/**
 * `review-depth` (#4635) for each reviewer order. A depth CODE chose (`full`: a workflow, an auth or security path, a gate-bearing Region) needs no provider and is applied whatever
 * the host declares; one the provider chose is applied too; `normal` by fallback is the order as it was. The depth rides the order as `reviewDepth`, which sets the effort the instance is
 * STARTED with ({@link spawnReviewer}), and its line rides the prompt, where the reviewer may raise it and never lower it.
 */
export async function withReviewDepth<T extends Enrichable>(orders: readonly T[], deps: EnrichDeps & { read?: typeof readDepthState; depth?: typeof reviewDepth }): Promise<(T & { reviewDepth?: Depth })[]> {
  const { gh = defaultGh, read = readDepthState, depth = reviewDepth } = deps;
  const applied = new Map<string, Depth>();
  await Promise.all(orders.filter((o) => isReviewerOrder(o)).slice(0, ENRICH_AHEAD).map(async (order) => {
    try {
      const ref = orderPullRequestRef(order);
      const repo = ref === null ? null : codeRepositoryOf(ref.key);
      const state = ref === null || repo === null ? null : read({ repo, number: ref.number }, gh);
      if (state === null) return;
      const answer = await depth(state, enrichDecisionDeps(deps, order.causeKey));
      process.stderr.write(`wake: ${order.session} review depth ${answer.depth} by ${answer.by} (${answer.reason}).\n`);
      if (answer.by !== "none") applied.set(order.causeKey, answer.depth);
    } catch (err) {
      process.stderr.write(`wake: could not read the depth for ${order.session} (${firstLine(err)}) -- the order as the gate wrote it.\n`);
    }
  }));
  return orders.map((order) => {
    const chosen = applied.get(order.causeKey);
    return chosen === undefined ? order : { ...order, prompt: `${order.prompt}\n\n${depthLine(chosen)}`, reviewDepth: chosen };
  });
}

/**
 * The facts `endFinishedSpares` reads through, every one injected so the tick's teardown is tested without a host. `heldRows` and `rowState` answer `null` when GitHub could not be asked -- never `[]`, never a state.
 */
export type TeardownDeps = { spares: string[], registry: Record<string, SpareInstance>, now: number, run: (args: string[]) => string, heldRows: (role: string) => number[] | null,
  /** `role` is who held the row: a keyed spare's row numbers are its OWN tracker's, so the number alone asks the wrong repository (#4685). */
  rowState: (row: number, role: string) => string | null, worktrees: (role: string, rows: number[]) => SpareWorktree[], record: (cycle: SpareCycle) => void, warn: (line: string) => void,
  /** WHY the last `heldRows(role)` answered `null`, so the line that leaves the instance running names the cause and not only the session (agent-org#4893). Absent says nothing. */
  unreadBecause?: (role: string) => string | null, };

/**
 * The tick's teardown step with its real dependencies, called by `work-tick` on every tick. It reports and
 * never throws: a broken teardown must not stop the tick that delivers work, and a swallowed one is the defect
 * this file exists to refuse -- so the failure is a line on stderr naming what to look at.
 *
 *
 * @param agents the workspace's agents, by label and status
 * @param ledgerPath the delivery ledger; the teardown's state lives beside it
 * @param [say] where a line about the teardown is said, stderr by default
 */
export function tearDownSpares(agents: { label: string; status: string; paneless?: boolean; }[], ledgerPath: string, say: (line: string) => void = (line) => process.stderr.write(line)) {
  try {
    const paths = sparePathsFrom(ledgerPath);
    mkdirSync(dirname(ledgerPath), { recursive: true });
    const unread = new Map<string, string>();
    const held = heldRowsReadOncePerTick();
    const { ended, registry } = endFinishedSpares(agents, {
      spares: spareInstances(agents), registry: readSpareRegistry(paths.registry), now: Date.now(), run: defaultRun,
      heldRows: (role) => heldRowsOfSpare(role, unread, { read: held }), unreadBecause: (role) => unread.get(role) ?? null,
      rowState: (row, role) => { const repo = trackerOfSpare(role); return repo === null ? null : rowStateOf(row, repo); },
      worktrees: (role, rows) => spareWorktrees({ role, rows, repoRoot: repoRootOfSpare(role) }),
      record: (cycle) => appendSpareCycle(paths.cycles, cycle),
      warn: (line) => say(`${line}\n`),
    });
    writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
    for (const c of ended) say(`ENDED ${c.role} (#${c.row ?? "none"}, ${c.clean ? "clean" : "NOT clean"}): ${c.why}\n`);
  } catch (err) {
    say(`teardown FAILED (${firstLine(err)}): no spare was ended this tick, and none was recorded.\n`);
  }
}

/** The repository root `role`'s worktrees are listed in: the tick's checkout, or the declared clone of its tracker's repository (#4685). THROWS when there is none, so no worktree reads as clean for want of a clone. */
function repoRootOfSpare(role: string): string {
  const key = familyMember(role)?.key ?? "";
  if (key === "") return HOME_CHECKOUT;
  const found = keyedClone(key);
  if ("refusal" in found) throw new Error(`no clone of \`${key}\` to read ${role}'s worktrees in (${found.refusal})`);
  return found.clone;
}

/**
 * #942: THE ROWS EACH SPARE HOLDS, READ ONCE PER TRACKER PER TICK. `tearDownSpares` asked for one `in-progress` list per live spare every tick
 * (12.5 a tick measured, none cached), each the same question with one `session:` label changed. ONE list of a tracker's `in-progress` rows
 * answers every spare on that tracker: a spare's rows are the ones carrying its own `session:<role>` label, the filter `lookupOtherHeldIssues`
 * applies to the same read.
 *
 * A FAILED READ IS THE TICK'S ANSWER for that tracker too: it is remembered, every spare on it throws the same failure (so `heldRowsOfSpare`
 * gives each its cause), and the tracker is not asked again within the tick. Never `[]` for a failure: "could not read who holds what" is not
 * "nobody does".
 *
 * @returns the reader `heldRowsOfSpare` takes as `read`; its memory lives in this closure, so make ONE per tick
 */
export function heldRowsReadOncePerTick(): typeof lookupOtherHeldIssues {
  const lists = new Map<string, { rows: ReturnType<typeof readClaimedRows>; } | { failed: unknown; }>();
  return (role, excludeIssueNumber, { repo, run = defaultGh } = {}) => {
    const key = repo ?? "";
    let list = lists.get(key);
    if (list === undefined) {
      try {
        list = { rows: readClaimedRows({ run, repo }) };
      } catch (failed) {
        list = { failed };
      }
      lists.set(key, list);
    }
    if ("failed" in list) throw list.failed;
    const mine = `${SESSION_PREFIX}${role}`;
    return list.rows.filter((row) => row.labels.some((label) => label.name === mine))
      .map((row) => row.number).filter((n) => n !== excludeIssueNumber);
  };
}

/**
 * The rows `role` holds, read in ITS tracker: `null` when that cannot be asked, so the teardown leaves the instance running (#4685).
 *
 * A `null` IS GIVEN ITS CAUSE in `causes` (agent-org#4893): `lookupOtherHeldIssues` swallows the error by design, and the line that said "could not
 * read the rows ... leaving it running" 15 times a tick named neither a cause nor which tracker. Measured 2026-10-10: every session failed alike, keyed
 * and unkeyed, in the two windows the GraphQL pool was exhausted -- a read of a pool that was down, which no line said, so it read as a keyed-tracker bug.
 * @param role the spare whose held rows are read
 * @param causes written to, keyed by role: the failed read's own stderr line, or why no read was attempted
 * @param [deps] `read` is the reader and `gh` the runner it is handed: seams, so the tracker a keyed role is asked in is tested without GitHub
 * @param [deps.read] the reader of the role's held rows, `lookupOtherHeldIssues` unless given
 * @param [deps.gh] the runner the read is handed, `defaultGh` unless given
 */
export function heldRowsOfSpare(role: string, causes: Map<string, string>,
  { read = lookupOtherHeldIssues, gh = defaultGh }: { read?: typeof lookupOtherHeldIssues; gh?: (args: string[]) => string; } = {}): number[] | null {
  causes.delete(role);
  const repo = trackerOfSpare(role);
  if (repo === null) {
    causes.set(role, "its tracker key is not one the project declares");
    return null;
  }
  const run = (args: string[]) => {
    try {
      return gh(args);
    } catch (err) {
      causes.set(role, `${repo ?? "the first tracker"}: ${herdrReason(err)}`);
      throw err;
    }
  };
  let rows: number[] | null;
  try {
    rows = read(role, 0, repo === undefined ? { run } : { repo, run });
  } catch (err) {
    // A read the tick remembers as failed throws for every spare on that tracker (`heldRowsReadOncePerTick`), and no `run` ran for this one.
    causes.set(role, `${repo ?? "the first tracker"}: ${herdrReason(err)}`);
    return null;
  }
  if (rows === null && !causes.has(role)) causes.set(role, `${repo ?? "the first tracker"}: the answer was not a list of rows`);
  return rows;
}

/**
 * THE TRACKER A SPARE'S ROW LIVES IN (#4685): `{}` for the first tracker's (`worker-481`), `{ repo }` for another's (`worker-agent-org-481`), and `null` when the
 * name carries a key the project does not declare -- which the teardown reads as "cannot ask", never as the first tracker's.
 */
function trackerOfSpare(role: string): string | null | undefined {
  const key = familyMember(role)?.key ?? "";
  return key === "" ? undefined : trackerRepositoryOf(key);
}

/**
 * END EVERY SPARE INSTANCE WHOSE ROW HAS CLOSED, and write one ledger line for each ending. The tick's
 * teardown step (#2323); {@link spareDecision} is the rule and {@link cycleVerdict} the reading.
 *
 * ASKED ON EVERY TICK, INCLUDING A QUIET ONE, because an instance's row closing is exactly the event that
 * produces no order -- a gate with nothing to say is the tick on which a finished spare most needs closing.
 * So this is called by `work-tick` before its quiet exit and not from `wake`, which a quiet gate never runs.
 *
 * EVERY PRESENT SPARE IS OBSERVED, WORKING OR NOT: the row it holds is recorded while it holds it, because
 * closing the row removes the `session:` label and with it the only account of what the instance did.
 * A spare no earlier tick saw (started before this shipped, or by hand) is ADOPTED as first seen now -- its
 * unclaimed clock starts at the adoption, never at a spawn nobody recorded.
 *
 * A LOOKUP THAT CANNOT ASK ENDS NOTHING: an unread label list would read as "holds no row" and end a
 * working engineer. And a workspace that will not close is left, said, and retried -- no line is written for
 * an ending that did not happen.
 *
 * A REGISTERED INSTANCE WITH NO WORKSPACE IS SETTLED HERE TOO (#2860, {@link settleGoneInstances}): since #2469 a
 * spare is named `worker-<row>`, so an address is never spawned twice and the settle that `registerSpawn` runs for the
 * SAME address never fires -- the registry grew a stale entry per finished engineer.
 */
export function endFinishedSpares(agents: { label: string; status: string; paneless?: boolean; }[], deps: TeardownDeps): { ended: SpareCycle[]; registry: Record<string, SpareInstance>; } {
  const registry = { ...deps.registry };
  const ended: SpareCycle[] = [];
  for (const role of deps.spares) {
    const agent = agents.find((a) => a.label === role);
    if (agent === undefined) continue; // A partial read looks the same as absence, so this records nothing.
    const held = deps.heldRows(role);
    if (held === null) {
      const because = deps.unreadBecause?.(role);
      deps.warn(`teardown: could not read the rows "${role}" holds -- leaving it running${because ? ` (${because})` : ""}.`);
      continue;
    }
    const before = registry[role] ?? { spawnedAt: deps.now, rows: [] };
    const instance = { spawnedAt: before.spawnedAt, rows: [...new Set([...before.rows, ...held])] };
    registry[role] = instance;
    // A paneless seat's rows are read only when it is paneless, so a readable seat costs no GitHub read here (#1519).
    const paneless = agent.paneless === true;
    const rowsClosed = paneless && instance.rows.every((row) => deps.rowState(row, role) === "CLOSED");
    const decision = spareDecision({ status: agent.status, paneless, rowsClosed, instance, held, now: deps.now });
    if (!decision.end) continue;
    const cycle = closeInstance(role, instance, decision.failed, deps);
    if (cycle === null) continue;
    ended.push(cycle);
    delete registry[role];
  }
  for (const { role, cycle } of settleGoneInstances(agents, registry, deps)) {
    ended.push(cycle);
    delete registry[role];
  }
  return { ended, registry };
}

/**
 * Close one instance's workspace and write its ledger line -- or `null`, with a warning, when the workspace
 * could not be closed. The verdict is read BEFORE the close, while the worktree and the rows are still there
 * to be read.
 */
function closeInstance(role: string, instance: SpareInstance, failed: string | undefined, deps: TeardownDeps): SpareCycle | null {
  const id = workspaceIdOf(deps.run, role);
  if (id === null) {
    deps.warn(`teardown: "${role}" is finished but its workspace id is not exactly one -- left running.`);
    return null;
  }
  const row = instance.rows.length > 0 ? instance.rows[instance.rows.length - 1] : null;
  const verdict = failed === undefined ? readVerdict(role, instance, deps) : { clean: false, why: failed };
  try {
    deps.run(["--session", "org", "workspace", "close", id]);
  } catch (err) {
    deps.warn(`teardown: "${role}" (${id}) could not be closed (${firstLine(err)}) -- retried next tick.`);
    return null;
  }
  const cycle = { role, row, at: deps.now, rows: instance.rows, ...verdict };
  deps.record(cycle);
  return cycle;
}

function readVerdict(role: string, instance: SpareInstance, deps: TeardownDeps): { clean: boolean; why: string; } {
  const rows = instance.rows.map((number) => ({ number, state: deps.rowState(number, role) ?? "UNREADABLE" }));
  return cycleVerdict({ role, rows, held: [], worktrees: deps.worktrees(role, instance.rows) });
}

/**
 * Where a live workspace's id is, by its label -- or `null` when there is not exactly one. A caller that ends ONE
 * workspace (an engineer's) must never close by guessing which of two was meant; the reviewer's ending closes them all instead.
 */
export function workspaceIdOf(run: (args: string[]) => string, label: string): string | null {
  const ids = workspaceIdsOf(run, label);
  return ids.length === 1 ? ids[0] : null;
}

/**
 * SETTLE EVERY REGISTRY ENTRY WHOSE WORKSPACE IS GONE AND WHOSE ROWS GITHUB SAYS ARE ALL CLOSED (#2860), as a failed
 * cycle through {@link absentInstanceCycle} (the line {@link settleAbsentInstance} writes). `registry` is not changed: each
 * settled role is returned with the cycle written for it, in the registry's order, and the caller deletes those roles from its copy.
 *
 * THREE READINGS MUST AGREE, AND ANY ONE MISSING LEAVES THE ENTRY: the role is absent from a listing that
 * {@link listingIsComplete} calls complete (a partial one reads every instance absent, #2465); the entry names at
 * least one row (an entry that recorded none has nothing to ask GitHub); and every row's state READ as `CLOSED`
 * (`null`, an open row and any other state keep it). The closed rows are what a single complete listing lacks:
 * it cannot prove a workspace is really gone, but a spare whose every row is closed has no work left to lose.
 */
function settleGoneInstances(agents: { label: string; status: string; }[], registry: Readonly<Record<string, SpareInstance>>, deps: TeardownDeps): { role: string; cycle: SpareCycle; }[] {
  if (!listingIsComplete(agents)) return [];
  const settled: { role: string; cycle: SpareCycle; }[] = [];
  for (const [role, instance] of Object.entries(registry)) {
    if (agents.some((a) => a.label === role)) continue;
    if (instance.rows.length === 0 || !instance.rows.every((row) => deps.rowState(row, role) === "CLOSED")) continue;
    const cycle = absentInstanceCycle(role, instance, deps.now);
    deps.record(cycle);
    settled.push({ role, cycle });
  }
  return settled;
}

/**
 * The worktrees a spare role made for these rows: stamped by the role (`row-claim` stamps every tree it makes,
 * #1128) and named for a row -- `wt-<row>` or a branch ending `-<row>`, the shape every claim here has. Read
 * from git, and each fact carries "could not read" as its own answer.
 */
export function spareWorktrees({ role, rows, repoRoot, run = defaultGit }: { role: string; rows: number[]; repoRoot: string; run?: (cmd: string, args: string[], opts?: object) => string; }): SpareWorktree[] {
  const named = (path: string, branch: string | null) => rows.some(
    (row) => path.endsWith(`/wt-${row}`) || (branch !== null && branch.endsWith(`-${row}`)));
  return parseWorktreeList(run("git", ["worktree", "list", "--porcelain"], { cwd: repoRoot }))
    .filter((tree) => !isPrimaryWorktree(tree.path) && named(tree.path, tree.branch)
      && worktreeOwner(tree.path) === role)
    .map((tree) => ({ path: tree.path, clean: isWorkingTreeClean(tree.path, { run }),
      merge: tree.branch === null ? detachedMergeStatus(tree.path, { run }) : mergeStatus(repoRoot, tree.branch, { run }) }));
}

/** Everything a release needs from the host, every one a seam so the whole of it is tested without one. */
export type ReleaseDeps = { run: (args: string[]) => string, exec: Exec, io: import("../claim-stall/stall-causes-and-claim-readings.ts").HostReads, now: number, agents: { label: string, status: string }[], isSpare: (label: string) => boolean, host: { worktreesDir: string, primary: string, exists: (path: string) => boolean }, env: Record<string, string>, gh: (args: string[]) => string, warn: (line: string) => void, cycle: (cycle: SpareCycle) => void, dropInstance: (role: string) => SpareInstance | undefined, keepInstance: (role: string, row: number) => SpareInstance, remember: (row: number, kept: KeptClaim | null) => void,
  /** agent-org#834: the repository a tracker KEY declares, and the host's clone of it -- seams for a keyed request, defaulting to the live declaration and `host.json` */
  trackerRepo?: (key: string) => string | null, cloneOf?: (key: string) => { clone: string } | { refusal: string }, };

/**
 * Did a session act between two instants: an assistant entry in its transcript strictly between them. "No entry between the delivery and the
 * restart" implies none of the moves done-when 11 lists, so this errs toward NOT re-sending -- a session that read the order and did
 * something small is left alone. `true` for anything unestablishable: absence of evidence is not evidence a delivery was killed.
 * @param timestamps asked once per session by the caller (`assistantTimestamps`, memoised)
 */
export function sessionMoved(timestamps: (label: string) => number[] | null): (label: string, from: number, to: number) => boolean {
  return (label, from, to) => {
    const times = timestamps(label);
    return times === null || times.some((at) => at > from && at < to);
  };
}

/**
 * Every AUTHORED order the queue records as delivered, with its text, oldest first: `{ id, session, prompt, decision, at }`. The text is
 * still in the queue file -- a delivery is a line APPENDED, never an erasure (#2009) -- which is what makes a re-send possible at all: an
 * authored order has no second copy anywhere else.
 */
export function readDeliveredHandoffs(path: string, read: typeof readFileSync = readFileSync): { id: string; session: string; prompt: string; decision: boolean; at: number; }[] {
  const raw = readTextOrNull(path, read);
  if (raw === null) return [];
  const latest: Map<string, any> = new Map();
  const delivered: { id: string; session: string; prompt: string; decision: boolean; at: number; }[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    const entry = JSON.parse(line);
    const id = deliveredId(entry);
    if (id === null && typeof entry.id === "string") latest.set(entry.id, entry);
    if (id !== null && latest.has(id)) {
      const text = latest.get(id);
      delivered.push({ id, session: text.session, prompt: text.prompt, decision: declaresDecision(text), at: Number(entry.at) });
    }
  }
  return delivered;
}

/**
 * The order a THRASHED session's own pane does NOT get, and `product-manager` gets instead -- THIS IS #2745's FIX. Before it, whatever
 * next had something to say to a thrashed session said the SAME THING it always says, because nothing distinguished "finished a turn"
 * from "the turn ended because Claude Code's own autocompact guard gave up on it" (#2743: worker-2623, 139 compactions, 5.4 hours, to a
 * human's manual interruption -- no code-level stop). A plain resume (`resumePrompt`'s own shape) would very likely do exactly that
 * again: whatever filled its context is still there, unread, and "continue where you left off" reopens it. So the thrashed session gets
 * NOTHING here -- no resume, no order -- and the decision goes to `product-manager`, the routing rule's own reader for a report that
 * needs one (`.claude/rules/org-routing-and-timers.md`).
 */
export function thrashEscalationPrompt(label: string): string {
  return `\`${label}\`'S PANE ENDED ITS LAST TURN IN CLAUDE CODE'S OWN AUTOCOMPACT THRASH GUARD, NOT AN ORDINARY FINISH: its last `
    + `output reads \`${THRASH_TEXT}\` -- context refilled to the limit within 3 turns of a compaction, 3 times in a row, so Claude `
    + "Code stopped the turn itself rather than compact a fourth time. `herdr` reports this pane exactly as it reports any other "
    + "finished turn (`idle`/`done`), so nothing else in the org would have told you.\n"
    + `${label} WAS NOT RESUMED: whatever filled its context is still there, unread, and "continue where you left off" would very `
    + "likely refill it and trip the same guard again -- the defect this exists to stop, not repeat.\n"
    + "READ ITS ROW AND ITS WORKTREE FIRST, then pick one: RELEASE the claim so a fresh instance starts clean in the same worktree "
    + `(nothing built is lost); or, if it should keep the context it has, prompt it explicitly with \`pnpm run prompt:session `
    + `${label} "/clear, then re-read the row and continue"\` rather than a bare resume.`;
}

/**
 * The prompt an interrupted session gets: PLAIN (queued with `resume: true`, so it is never behind a `/clear`), naming what happened and what to
 * do -- and that nothing was cleared, because that is the property that makes it a resume.
 * WHY "killed mid-turn" IS THE FIRST GUESS (moved out of the order, #3444): the OOM killer / a `herdr.service` restart on 2026-09-25 took every session
 * at once, and `idle` is what herdr reports for each of them.
 */
export function resumePrompt(): string {
  return `YOU WERE INTERRUPTED. Your pane's last line reads \`${INTERRUPTED_TEXT}\` and has read it for at least ${INTERRUPTED_SETTLE_MS / 60_000} minutes: `
    + "the process under you was most likely killed mid-turn (a restart of `herdr.service`, or the kernel's OOM killer), and `idle` is what herdr reports for that, so nothing has told you until now. Claude Code prints the same line when a "
    + "PERSON presses Esc: if you were stopped on purpose, say so on the row and stop.\n"
    + "OTHERWISE RESUME WHERE YOU LEFT OFF. This is a plain prompt and NOTHING WAS CLEARED: your context is intact. THE ROW IS THE STATE: re-read the "
    + "row you hold and its pull request, run `git status` and `git log origin/main..HEAD` in your worktree, then continue what you were "
    + "doing. If it is already finished, say so on the row and stop.";
}

/**
 * The roles the drain holds back this tick. A ledger or roster that cannot be READ lifts the drain and says so:
 * an unreadable file is not a clean bill, and the alternative -- routing on a guess -- is what a drain that could
 * strand every new row would do.
 */
export function drainNow(cyclesPath: string): string[] {
  try {
    return activeDrain({ cycles: cyclesPath });
  } catch (err) {
    process.stderr.write(`wake: could not read the drain (${firstLine(err)}) -- treating it as LIFTED this tick.\n`);
    return [];
  }
}

function rowStateOf(row: number, repo?: string): string | null {
  try {
    return rows().rowStateOf({ number: row, repo, run: defaultGh });
  } catch {
    return null;
  }
}

/**
 * The tick's queue, AFTER every order to an ended session has been re-addressed or dropped (#2459), and what was
 * said about each. THE EVIDENCE IS READ FOR A QUEUE THAT NAMES A TARGET NOT IN HERDR'S LIST ONLY -- the common tick
 * pays no file read -- and an evidence file that cannot be read settles nothing, says so, and leaves the queue as
 * it found it: an order is dropped only on a reading that was made. The queue is RE-READ after a settlement, so an
 * order re-addressed this tick is delivered this tick and the log, not this function, says what is waiting.
 */
export function settleEndedOrders(handoffs: ReturnType<typeof readHandoffs>, agents: { label: string; status: string; }[], { queuePath, ledgerPath }: { queuePath: string; ledgerPath: string; }): ReturnType<typeof readHandoffs> {
  if (!handoffs.some((h) => isAbsent(h.session, agents))) return handoffs;
  try {
    const ended = endedSessionsAt(ledgerPath);
    const { settled, lines } = resolveEndedHandoffs(handoffs, { agents, ended, holder: holderOf, queuePath });
    for (const line of lines) process.stderr.write(line);
    return settled.length === 0 ? handoffs : readHandoffs(queuePath);
  } catch (err) {
    process.stderr.write(`ENDED-SESSION CHECK FAILED (${firstLine(err)}): no order was re-addressed or dropped this tick.\n`);
    return handoffs;
  }
}
