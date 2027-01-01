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
import { COMMIT_MARK } from "./git-output.ts";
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
export const branchWith = (...present: string[]): Branch => ({ head: "a".repeat(40), start: "a".repeat(40), present: new Set(present), commits: [], calls: [] });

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
  if (command === "ls-tree") return pathsOf(commandArguments).filter((path) => isOn(branch, path)).map((path) => `${path}\0`).join("");
  if (command === "log") return logged(branch, commandArguments);
  if (command === "diff") return diffed(branch, present(commandArguments.at(-1), "the last argument of the git command"));
  throw new Error(`refused: git ${commandArguments.join(" ")}`);
}

/** The paths `commandArguments` name after their `--`. */
const pathsOf = (commandArguments: readonly string[]): string[] => commandArguments.slice(commandArguments.indexOf("--") + 1);

/** Whether `branch` has the file or folder `path`. */
const isOn = (branch: Branch, path: string): boolean => [...branch.present].some((file) => file === path || file.startsWith(`${path}/`));

/** What `log` prints over `branch` for `commandArguments`: the commits that removed one of the paths asked since `--since`, or, with `--not`, every commit down to the one it names. */
function logged(branch: Branch, commandArguments: readonly string[]): string {
  const not = commandArguments.indexOf("--not");
  if (not !== -1) return newerThan(branch, present(commandArguments[not + 1], "the commit after --not").replace("^@", "")).map(printedCommit).join("");
  const since = Date.parse(present(commandArguments.find((each) => each.startsWith("--since=")), "the since argument of the log command").slice("--since=".length));
  const paths = pathsOf(commandArguments);
  return branch.commits.filter((commit) => Date.parse(commit.at) >= since && commit.rows.some((row) => paths.some((path) => doesRemove(row, path)))).map(printedCommit).join("");
}

/** The commits of `branch` down to the commit `old`, which ends them when the branch still has it. A head that removed nothing is no commit the stand-in holds, so it is listed as one. */
function newerThan(branch: Branch, old: string): Commit[] {
  const at = branch.commits.findIndex(({ commit }) => commit === old);
  if (at !== -1) return branch.commits.slice(0, at + 1);
  return old === branch.start ? [...branch.commits, { commit: old, at: "2026-12-01T00:00:00Z", subject: "init", rows: [] }] : branch.commits;
}

/** One commit, its `commit` id, its time `at`, its `subject` and its `rows`, as `log -z --name-status` prints it: a rename as the removal and the addition `--no-renames` makes of it. */
const printedCommit = ({ commit, at, subject, rows }: Commit): string => `${COMMIT_MARK}${commit}\0${at}\0${subject}\0\n${rows.flatMap(unrenamed).map(printedRow).join("")}`;

/** A rename of `row` as a removal and an addition; any other row as it is. */
const unrenamed = (row: DiffRow): DiffRow[] => (row.status === "R" ? [{ status: "D", path: row.path }, { status: "A", path: present(row.to, "the new path of a rename") }] : [row]);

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
