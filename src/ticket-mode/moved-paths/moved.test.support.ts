/** A stand-in clone and a pool over it, shared by the tests of moved paths (HEY-444). No program is started. */
import { readFileSync } from "node:fs";

import { present } from "../../lib/present.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { markRunning, markStarting, recordPaths, resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { DiffRow } from "./find.types.ts";
import type { Branch, Commit, Started } from "./moved.test.support.types.ts";

export const REPO = "announcement-emulator";
export const CLONE = "/clone";
export const PREDICT = "middleware/runtime/predict.py";
export const FROM_THE_TOP = "middleware/runtime/test_a11_1004_from_the_top.py";

/** The file list of announcement-emulator #343, as `git diff --name-status` gives it. */
export const PULL_343: readonly DiffRow[] = readFileSync(new URL("fixtures/pull-343.name-status.txt", import.meta.url), "utf8").trimEnd().split("\n")
  .map(rowOfLine);

/** The commit that merged #343. */
export const SPLIT: Commit = { commit: "78d7c13de62d7e5c4322d7c093315097cb779e33", at: "2026-12-26T16:32:12Z", subject: "Merge pull request #343 from a11ign/admin/a11-1001", rows: PULL_343 };

/** The row of one `line` of `git diff --name-status`. */
function rowOfLine(line: string): DiffRow {
  const [status, path] = line.split("\t", 2);
  return { status, path };
}

/** A branch that holds `present`, with no commit that removed anything. */
export const branchWith = (...present: string[]): Branch => ({ head: "a".repeat(40), present: new Set(present), commits: [], calls: [] });

/**
 * Land `commit` on `branch`: what it removes or renames away goes, what it adds comes, and the head moves.
 * @param branch the branch of the stand-in clone
 */
export function land(branch: Branch, commit: Commit): void {
  for (const row of commit.rows) applyRow(branch.present, row);
  branch.commits.unshift(commit);
  Object.assign(branch, { head: commit.commit });
}

/**
 * What one `row` of a commit does to the paths `present`.
 * @param present the paths on the branch
 */
function applyRow(present: Set<string>, row: DiffRow): void {
  if (row.status === "D" || row.status === "R") present.delete(row.path);
  const added = row.status === "A" ? row.path : row.to;
  if (added !== undefined) present.add(added);
}

/** A git over `branch`, for the clone at {@link CLONE}. It records each call, and refuses every command the move search does not run, `fetch` and `ls-remote` among them. */
export const movedGit = (branch: Branch): Git => async (cwd, commandArguments) => {
  branch.calls.push([...commandArguments]);
  if (cwd !== CLONE || branch.broken === true) throw new Error("fatal: not a git repository");
  return answered(branch, commandArguments);
};

/** What the stand-in answers to `commandArguments` over `branch`. */
function answered(branch: Branch, commandArguments: readonly string[]): string {
  const command = commandArguments[0] === "--literal-pathspecs" ? commandArguments[1] : commandArguments[0];
  if (command === "rev-parse") return `${branch.head}\n`;
  if (command === "ls-tree") return listed(branch, present(commandArguments.at(-1), "the last argument of the git command"));
  if (command === "log") return logged(branch, commandArguments);
  if (command === "diff") return diffed(branch, present(commandArguments.at(-1), "the last argument of the git command"));
  throw new Error(`refused: git ${commandArguments.join(" ")}`);
}

/** What `ls-tree` prints of `path` on `branch`. */
const listed = (branch: Branch, path: string): string => ([...branch.present].some((file) => file === path || file.startsWith(`${path}/`)) ? `${path}\0` : "");

/** What `log` prints over `branch`: the newest commit since the `--since` of `commandArguments` that removed their last argument. */
function logged(branch: Branch, commandArguments: readonly string[]): string {
  const since = Date.parse(present(commandArguments.find((each) => each.startsWith("--since=")), "the since argument of the log command").slice("--since=".length));
  const path = present(commandArguments.at(-1), "the last argument of the git command");
  const found = branch.commits.find((commit) => Date.parse(commit.at) >= since && commit.rows.some((row) => doesRemove(row, path)));
  return found === undefined ? "" : `${found.commit}\0${found.at}\0${found.subject}\n`;
}

/** Whether a row of `status` at `path` removes the `claimed` path, or a file under that folder. */
const doesRemove = ({ status, path }: DiffRow, claimed: string): boolean =>
  (status === "D" || status === "R") && (claimed.endsWith("/") ? path.startsWith(claimed) : path === claimed);

/** What `diff --name-status -z` prints of the commit `id` of `branch`. */
const diffed = (branch: Branch, id: string): string => present(branch.commits.find(({ commit }) => commit === id), "the commit of the branch with that id").rows.map(printedRow).join("");

/** One row, its `status`, `path` and new path `to`, as `-z` prints it. */
const printedRow = ({ status, path, to }: DiffRow): string => [status, path, ...(to === undefined ? [] : [to]), ""].join("\0");

/** A ticket of the key `key`. */
const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "A11", project: null, priority: 0 }) as Ticket;

/** When the plans of {@link movedPool} were written: before #343. */
export const PLANNED_AT = "2026-12-26T09:00:00.000Z";

/** The code host of these tests: every call to it is refused. */
const refusingHost = new Proxy({}, { get: () => { throw new Error("no code host call is made"); } });

/**
 * A queue of the runs `plans` names (by key, each with its plan's paths in {@link REPO}), stamped as planned at {@link PLANNED_AT}, the keys of `running` at work, and a pool over the stand-in clone of `branch`.
 * @param branch what the clone holds
 * @param plans the paths of each run's plan
 * @param running the keys of the runs at work
 */
export function movedPool(branch: Branch, plans: Readonly<Record<string, readonly string[]>>, running: readonly string[] = []) {
  const clock = { at: Date.parse("2026-12-26T17:00:00.000Z") };
  let queue = queuedOn(plans, { running, at: clock.at });
  const store = { get: () => queue, set: (next: typeof queue) => { queue = next; } };
  const context = { store, settings: { clones: { [REPO]: CLONE }, planner: {} }, source: { detachPlan: async () => {} }, codeHost: refusingHost,
    git: movedGit(branch), readMs: 10_000, now: () => clock.at, recordSaid: new Set<string>() } as unknown as PoolContext;
  const entry = (key: string): Entry => present(store.get().entries.find((each) => each.ticket.key === key), "the queue entry of the ticket key");
  return { context, clock, store, entry };
}

/** The queue of the runs of `plans`, those `running` names started `at` that time. */
function queuedOn(plans: Readonly<Record<string, readonly string[]>>, { running, at }: Started): Queue {
  const keys = Object.keys(plans);
  const enqueued = resumeQueue(enqueue(emptyQueue(keys.length), keys.map(ticket), { choice: { model: "opus", effort: "high" }, now: Date.parse(PLANNED_AT) }));
  let queue = recordPaths(enqueued, new Map(keys.map((key) => [key, plans[key].map((path) => `${REPO}:${path}`)])));
  for (const key of running) queue = markRunning(markStarting(queue, key, { now: at }), key, { workspace: `w-${key}`, pane: `${key}:p1` });
  const stamp = { updatedAt: PLANNED_AT, ticketRead: PLANNED_AT, hash: "h", files: [], description: "", named: [] };
  return { ...queue, entries: queue.entries.map((each) => ({ ...each, projectRepo: REPO, regionPaths: [] as string[], plannedAgainst: stamp })) };
}
