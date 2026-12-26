/**
 * The tick's spare teardown: ends each finished spare instance, closes its workspace and writes its ledger line, and reads the rows and worktrees each one held.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { readClaimedRows } from "../../ticket-port/rows-by-label.ts";
import { lookupOtherHeldIssues } from "../../row-claim/own-pr-health-rule.ts";
import { isPrimaryWorktree } from "../../lib/git/primary-worktree.ts";
import { parseWorktreeList, workingTreeCleanOf, mergeStatus, detachedMergeStatus } from "../../lib/git/worktree-git.ts";
import { worktreeOwner } from "../../worktree/worktree-owner-program.ts";
import { familyMember } from "../../pulls/arm-pr-program.ts";
import { listingIsComplete, firstLine, herdrReason } from "../../agents/herdr-agents.ts";
import { defaultGh } from "../exit-and-limits.ts";
import type { SpareInstance } from "../exit-and-limits.types.ts";
import { keyedClone } from "../release-line-and-seats/kept-trees-and-claim-target.ts";
import { trackerRepositoryOf } from "../fyi-queue.ts";
import { cycleVerdict, spareDecision, spareInstances } from "../merge-queue-wait.ts";
import type { SpareWorktree } from "../merge-queue-wait/spare-instances.types.ts";
import { absentInstanceCycle, appendSpareCycle, readSpareRegistry } from "../fyi-delivery-and-limits.ts";
import type { SpareCycle } from "../fyi-delivery-and-limits.types.ts";
import { sparePathsFrom } from "../session-endings.ts";
import { rows } from "../../plugins/rows.ts";
import { defaultRun, defaultGit } from "../../reviewer/reviewer-gate-sync.ts";
import { workspaceIdsOf } from "../../ticket-mode/reviewer-gate/reviewer-workspaces.ts";
import type { CommandRunner, LiveAgent } from "../index.types.ts";
import type {
  CloseInstanceInput, CloseWorkspaceInput, DecisionInput, EndedRole, EndedSpares, EndRunningInput, EndSpareInput, HeldRowReadersInput,
  HeldRowsCheckInput, HeldRowsOfSpareOptions, LineSink, ReadHeldRowsInput, RecordedInstanceInput, RecordingRunInput, RowsOutcome, RunTeardownInput,
  SettleAbsentRoleInput, SpareWorktreesInput, TeardownAgent, TeardownDependencies, TeardownDependenciesInput, TeardownWritersInput, UnansweredCauseInput,
} from "./spare-teardown.types.ts";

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
export function tearDownSpares(agents: TeardownAgent[], ledgerPath: string, say: LineSink = (line) => process.stderr.write(line)) {
  try {
    runTeardown({ agents, ledgerPath, say });
  } catch (error) {
    say(`teardown FAILED (${firstLine(error)}): no spare was ended this tick, and none was recorded.\n`);
  }
}

function runTeardown({ agents, ledgerPath, say }: RunTeardownInput): void {
  const paths = sparePathsFrom(ledgerPath);
  mkdirSync(dirname(ledgerPath), { recursive: true });
  const unread = new Map<string, string>();
  const held = heldRowsReadOncePerTick();
  const { ended, registry } = endFinishedSpares(agents, teardownDependenciesOf({ agents, paths, say, unread, held }));
  writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
  for (const c of ended) say(`ENDED ${c.role} (#${c.row ?? "none"}, ${c.clean ? "clean" : "NOT clean"}): ${c.why}\n`);
}

function teardownDependenciesOf({ agents, paths, say, unread, held }: TeardownDependenciesInput): TeardownDependencies {
  return {
    spares: spareInstances(agents),
    registry: readSpareRegistry(paths.registry),
    now: Date.now(),
    run: defaultRun,
    ...heldRowReadersOf({ unread, held }),
    rowState: rowStateOfSpare,
    worktrees: worktreesOfSpare,
    ...teardownWritersOf({ paths, say }),
  };
}

function heldRowReadersOf({ unread, held }: HeldRowReadersInput): Pick<TeardownDependencies, "heldRows" | "unreadBecause"> {
  return {
    heldRows: (role) => heldRowsOfSpare(role, unread, { read: held }),
    unreadBecause: (role) => unread.get(role) ?? null,
  };
}

function teardownWritersOf({ paths, say }: TeardownWritersInput): Pick<TeardownDependencies, "record" | "warn"> {
  return {
    record: (cycle) => appendSpareCycle(paths.cycles, cycle),
    warn: (line) => say(`${line}\n`),
  };
}

function rowStateOfSpare(row: number, role: string): string | null {
  const repository = trackerOfSpare(role);
  return repository === null ? null : rowStateOf(row, repository);
}

function worktreesOfSpare(role: string, rows: number[]): SpareWorktree[] {
  return spareWorktrees({ role, rows, repoRoot: repositoryRootOfSpare(role) });
}

/**
 * The repository root `role`'s worktrees are listed in: the tick's checkout, or the declared clone of its tracker's repository. THROWS when there is none, so no worktree reads as clean for want of a clone.
 * @param role the spare whose worktrees are listed
 */
function repositoryRootOfSpare(role: string): string {
  const key = familyMember(role)?.key ?? "";
  if (key === "") return HOME_CHECKOUT;
  const found = keyedClone(key);
  if ("refusal" in found) throw new Error(`no clone of \`${key}\` to read ${role}'s worktrees in (${found.refusal})`);
  return found.clone;
}

/**
 * The rows each spare holds, read once per tracker per tick. One list of a tracker's `in-progress` rows answers every spare on that tracker:
 * a spare's rows are the ones carrying its own `session:<role>` label, the filter `lookupOtherHeldIssues` applies to the same read.
 * A failed read is remembered for the tick, so every spare on that tracker throws the same failure (and `heldRowsOfSpare` gives each its cause),
 * and the tracker is not asked again within the tick. Never `[]` for a failure: "could not read who holds what" is not "nobody does".
 *
 * @returns the reader `heldRowsOfSpare` takes as `read`; its memory lives in this closure, so make ONE per tick
 */
export function heldRowsReadOncePerTick(): typeof lookupOtherHeldIssues {
  const lists = new Map<string, RowsOutcome>();
  return (role, excludeIssueNumber, { repo, run = defaultGh } = {}) => {
    const list = rowsOutcomeOnce(lists, { repo, run });
    if ("failed" in list) throw list.failed;
    const mine = `${SESSION_PREFIX}${role}`;
    return list.rows.filter((row) => row.labels.some((label) => label.name === mine))
      .map((row) => row.number).filter((n) => n !== excludeIssueNumber);
  };
}

function rowsOutcomeOnce(lists: Map<string, RowsOutcome>, { repo, run }: Parameters<typeof readClaimedRows>[0]): RowsOutcome {
  const key = repo ?? "";
  const remembered = lists.get(key);
  if (remembered !== undefined) return remembered;
  const outcome = readRowsOutcome({ run, repo });
  lists.set(key, outcome);
  return outcome;
}

function readRowsOutcome({ run, repo }: Parameters<typeof readClaimedRows>[0]): RowsOutcome {
  try {
    return { rows: readClaimedRows({ run, repo }) };
  } catch (error) {
    return { failed: error };
  }
}

/**
 * The tracker a spare's row lives in: `{}` for the first tracker's (`worker-481`), `{ repo }` for another's (`worker-agent-org-481`), and `null` when the
 * name carries a key the project does not declare -- which the teardown reads as "cannot ask", never as the first tracker's.
 * @param role the spare's role name
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- undefined is the first tracker, which rowStateOf and recordingRun take as left out, and null (from trackerRepositoryOf) is a key the project does not declare
function trackerOfSpare(role: string): string | null | undefined {
  const key = familyMember(role)?.key ?? "";
  return key === "" ? undefined : trackerRepositoryOf(key);
}

/**
 * The rows `role` holds, read in its own tracker: `null` when that cannot be asked, so the teardown leaves the instance running.
 * A `null` is given its cause in `causes`, since `lookupOtherHeldIssues` swallows the error by design and the line that leaves the instance running must name the cause and the tracker.
 * @param role the spare whose held rows are read
 * @param causes written to, keyed by role: the failed read's own stderr line, or why no read was attempted
 * @param [options] `read` is the reader and `gh` the runner it is handed: seams, so the tracker a keyed role is asked in is tested without GitHub
 * @param [options.read] the reader of the role's held rows, `lookupOtherHeldIssues` unless given
 * @param [options.gh] the runner the read is handed, `defaultGh` unless given
 */
export function heldRowsOfSpare(role: string, causes: Map<string, string>,
  { read = lookupOtherHeldIssues, gh = defaultGh }: HeldRowsOfSpareOptions = {}): number[] | null {
  causes.delete(role);
  const repository = trackerOfSpare(role);
  if (repository === null) {
    causes.set(role, "its tracker key is not one the project declares");
    return null;
  }
  const run = recordingRun({ gh, role, repo: repository, causes });
  const rows = readHeldRowsOf({ role, repo: repository, causes, read, run });
  return unansweredCause({ role, repo: repository, causes, rows });
}

function unansweredCause({ role, repo: repository = "the first tracker", causes, rows }: UnansweredCauseInput): number[] | null {
  if (rows === null && !causes.has(role)) causes.set(role, `${repository}: the answer was not a list of rows`);
  return rows;
}

function recordingRun({ gh, role, repo: repository = "the first tracker", causes }: RecordingRunInput): CommandRunner {
  return (arguments_) => {
    try {
      return gh(arguments_);
    } catch (error) {
      causes.set(role, `${repository}: ${herdrReason(error)}`);
      throw error;
    }
  };
}

function readHeldRowsOf({ role, repo: repository, causes, read, run }: ReadHeldRowsInput): number[] | null {
  try {
    return read(role, 0, repository === undefined ? { run } : { repo: repository, run });
  } catch (error) {
    causes.set(role, `${repository ?? "the first tracker"}: ${herdrReason(error)}`);
    return null;
  }
}

/**
 * End every spare instance whose row has closed, and write one ledger line for each ending. {@link spareDecision} is the rule and {@link cycleVerdict} the reading.
 * It runs on every tick, quiet ones included, because a row closing produces no order, and a quiet tick is when a finished spare most needs closing.
 * Every present spare is observed, working or not, because closing a row removes its `session:` label and with it the only account of what the instance did.
 * A spare no earlier tick saw is adopted as first seen now, so its unclaimed clock starts at the adoption, not at a spawn nobody recorded.
 * A lookup that cannot ask ends nothing, since an unread label list would read as "holds no row" and end a working engineer.
 * A workspace that will not close is left, said, and retried, so no line is written for an ending that did not happen.
 * A registered instance with no workspace is settled here too ({@link settleGoneInstances}), since a spare named `worker-<row>` is never spawned twice, so the settle that `registerSpawn` runs for its address never fires.
 * A partial read looks the same as absence, so a spare missing from `agents` records nothing.
 * Rows are read only for a paneless seat, so a readable seat costs no GitHub read here.
 * @param agents the workspace's agents, by label and status
 * @param dependencies the teardown's facts, every one injected
 */
export function endFinishedSpares(agents: TeardownAgent[], dependencies: TeardownDependencies): EndedSpares {
  const registry = { ...dependencies.registry };
  const endedNow = endRunningSpares({ agents, dependencies, registry });
  for (const { role } of endedNow) delete registry[role];
  const settled = settleGoneInstances(agents, registry, dependencies);
  for (const { role } of settled) delete registry[role];
  return { ended: [...endedNow, ...settled].map(({ cycle }) => cycle), registry };
}

function endRunningSpares({ agents, dependencies, registry }: EndRunningInput): EndedRole[] {
  const endedNow: EndedRole[] = [];
  for (const role of dependencies.spares) {
    const cycle = endSpareIfFinished({ role, agents, registry, dependencies });
    if (cycle !== null) endedNow.push({ role, cycle });
  }
  return endedNow;
}

function endSpareIfFinished({ role, agents, registry, dependencies }: EndSpareInput): SpareCycle | null {
  const agent = agents.find((a) => a.label === role);
  if (agent === undefined) return null;
  const held = heldRowsOrWarn({ role, dependencies });
  if (held === null) return null;
  const instance = recordedInstance({ role, held, registry, now: dependencies.now });
  const decision = decisionOf({ role, agent, instance, held, dependencies });
  if (!decision.end) return null;
  return closeInstance({ role, instance, failed: decision.failed, dependencies });
}

function heldRowsOrWarn({ role, dependencies }: HeldRowsCheckInput): number[] | null {
  const held = dependencies.heldRows(role);
  if (held === null) warnUnreadRows({ role, dependencies });
  return held;
}

function warnUnreadRows({ role, dependencies }: HeldRowsCheckInput): void {
  const because = dependencies.unreadBecause?.(role);
  dependencies.warn(`teardown: could not read the rows "${role}" holds -- leaving it running${because ? ` (${because})` : ""}.`);
}

function recordedInstance({ role, held, registry, now }: RecordedInstanceInput): SpareInstance {
  const before = registry[role] ?? { spawnedAt: now, rows: [] };
  const instance = { spawnedAt: before.spawnedAt, rows: [...new Set([...before.rows, ...held])] };
  Object.assign(registry, { [role]: instance });
  return instance;
}

function decisionOf({ role, agent, instance, held, dependencies }: DecisionInput): ReturnType<typeof spareDecision> {
  const isPaneless = agent.paneless === true;
  const rowsClosed = isPaneless && instance.rows.every((row) => dependencies.rowState(row, role) === "CLOSED");
  return spareDecision({ status: agent.status, paneless: isPaneless, rowsClosed, instance, held, now: dependencies.now });
}

/**
 * Close one instance's workspace and write its ledger line -- or `null`, with a warning, when the workspace
 * could not be closed. The verdict is read BEFORE the close, while the worktree and the rows are still there
 * to be read.
 * @param given the spare's role, registry record, and why its work failed when it did, and the teardown's facts
 * @param given.role the spare's role name
 * @param given.instance the spare's registry record
 * @param given.failed why the spare's work failed, or `undefined` when it did not
 * @param given.dependencies the teardown's facts, every one injected
 */
function closeInstance({ role, instance, failed, dependencies }: CloseInstanceInput): SpareCycle | null {
  const id = workspaceIdOf(dependencies.run, role);
  if (id === null) {
    dependencies.warn(`teardown: "${role}" is finished but its workspace id is not exactly one -- left running.`);
    return null;
  }
  const verdict = failed === undefined ? readVerdict(role, instance, dependencies) : { clean: false, why: failed };
  if (!didCloseWorkspace({ role, id, dependencies })) return null;
  const cycle = { role, row: lastRowOf(instance), at: dependencies.now, rows: instance.rows, ...verdict };
  dependencies.record(cycle);
  return cycle;
}

function lastRowOf(instance: SpareInstance): number | null {
  return instance.rows.length > 0 ? (instance.rows.at(-1) ?? null) : null;
}

function didCloseWorkspace({ role, id, dependencies }: CloseWorkspaceInput): boolean {
  try {
    dependencies.run(["--session", "org", "workspace", "close", id]);
    return true;
  } catch (error) {
    dependencies.warn(`teardown: "${role}" (${id}) could not be closed (${firstLine(error)}) -- retried next tick.`);
    return false;
  }
}

function readVerdict(role: string, instance: SpareInstance, dependencies: TeardownDependencies): ReturnType<typeof cycleVerdict> {
  const rows = instance.rows.map((number) => ({ number, state: dependencies.rowState(number, role) ?? "UNREADABLE" }));
  return cycleVerdict({ role, rows, held: [], worktrees: dependencies.worktrees(role, instance.rows) });
}

/**
 * Where a live workspace's id is, by its label -- or `null` when there is not exactly one. A caller that ends ONE
 * workspace (an engineer's) must never close by guessing which of two was meant; the reviewer's ending closes them all instead.
 * @param run the command runner that lists the workspaces
 * @param label the label the workspace carries
 */
export function workspaceIdOf(run: CommandRunner, label: string): string | null {
  const ids = workspaceIdsOf(run, label);
  return ids.length === 1 ? ids[0] : null;
}

/**
 * SETTLE EVERY REGISTRY ENTRY WHOSE WORKSPACE IS GONE AND WHOSE ROWS GITHUB SAYS ARE ALL CLOSED, as a failed
 * cycle through {@link absentInstanceCycle} (the line {@link settleAbsentInstance} writes). `registry` is not changed: each
 * settled role is returned with the cycle written for it, in the registry's order, and the caller deletes those roles from its copy.
 *
 * THREE READINGS MUST AGREE, AND ANY ONE MISSING LEAVES THE ENTRY: the role is absent from a listing that
 * {@link listingIsComplete} calls complete (a partial one reads every instance absent); the entry names at
 * least one row (an entry that recorded none has nothing to ask GitHub); and every row's state READ as `CLOSED`
 * (`null`, an open row and any other state keep it). The closed rows are what a single complete listing lacks:
 * it cannot prove a workspace is really gone, but a spare whose every row is closed has no work left to lose.
 * @param agents the workspace's agents, by label and status
 * @param registry the registry entries to settle; it is not changed
 * @param dependencies the teardown's facts, every one injected
 */
function settleGoneInstances(agents: LiveAgent[], registry: Readonly<Record<string, SpareInstance>>, dependencies: TeardownDependencies): EndedRole[] {
  if (!listingIsComplete(agents)) return [];
  const settled: EndedRole[] = [];
  for (const [role, instance] of Object.entries(registry)) {
    const one = settleAbsentRole({ role, instance, agents, dependencies });
    if (one !== null) settled.push(one);
  }
  return settled;
}

function settleAbsentRole({ role, instance, agents, dependencies }: SettleAbsentRoleInput): EndedRole | null {
  if (agents.some((a) => a.label === role) || instance.rows.length === 0 || instance.rows.some((row) => dependencies.rowState(row, role) !== "CLOSED")) return null;
  const cycle = absentInstanceCycle(role, instance, dependencies.now);
  dependencies.record(cycle);
  return { role, cycle };
}

/**
 * The worktrees a spare role made for these rows: stamped by the role (`row-claim` stamps every tree it makes,
 * and named for a row -- `wt-<row>` or a branch ending `-<row>`, the shape every claim here has. Read
 * from git, and each fact carries "could not read" as its own answer.
 * @param given the spare's role, its rows, the checkout git lists its trees in, and the git runner
 * @param given.role the spare whose worktrees these are
 * @param given.rows the rows a worktree must name to be the spare's
 * @param given.repoRoot the checkout the worktrees are listed in
 * @param given.run the git runner, `defaultGit` unless given
 */
export function spareWorktrees({ role, rows, repoRoot, run = defaultGit }: SpareWorktreesInput): SpareWorktree[] {
  const named = (path: string, branch: string | null) => rows.some(
    (row) => path.endsWith(`/wt-${row}`) || (branch !== null && branch.endsWith(`-${row}`)));
  return parseWorktreeList(run("git", ["worktree", "list", "--porcelain"], { cwd: repoRoot }))
    .filter((tree) => !isPrimaryWorktree(tree.path) && named(tree.path, tree.branch)
      && worktreeOwner(tree.path) === role)
    .map((tree) => ({ path: tree.path, clean: workingTreeCleanOf(tree.path, { run }),
      merge: tree.branch === null ? detachedMergeStatus(tree.path, { run }) : mergeStatus(repoRoot, tree.branch, { run }) }));
}

function rowStateOf(row: number, repository?: string): string | null {
  try {
    return rows().rowStateOf({ number: row, repo: repository, run: defaultGh });
  } catch {
    return null;
  }
}
