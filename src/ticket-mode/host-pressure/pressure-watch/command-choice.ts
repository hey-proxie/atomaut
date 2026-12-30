// @ts-check
/**
 * What the pressure watch stops for a named cause (HEY-381): one command, or a command that starts one child after another with all that runs below it. A process's TREE TOTAL is its own total, what its ended children added up to
 * and the tree totals of its living children. All of it is what the hold counted, so nothing from before the hold is in it.
 */
import type { RunProcess } from "../host-readings/run-processes.types.ts";
import { CAUSE_SHARE, keyOf } from "./command-keys.ts";
import type { Cause, Choice, Standing, Tree } from "./hold.types.ts";

/**
 * What to stop for `cause`, when its run has at least {@link CAUSE_SHARE} of all runs' total. The first of these that holds:
 * - the heaviest command has an ancestor above a command the hold already stopped: that ancestor, with what runs below it;
 * - the heaviest command itself has that share of the run's figure: it, alone;
 * - a loop (see {@link isLoop}): the smallest, with what runs below it;
 * - else the heaviest command alone, or nothing. PURE.
 *
 * @param cause the run named, with its heaviest command, or null
 * @param standing the processes of all runs, their tallies and what the hold stopped
 */
export function choiceOf(cause: Cause | null, standing: Standing): Choice | null {
  if (cause === null || cause.share < CAUSE_SHARE) return null;
  const tree = treeOf(cause.unit, standing);
  const { command, figure } = cause;
  if (command === null) return loopChoice(tree, figure);
  const again = aboveAStop(command.process, tree);
  if (again !== undefined) return wholeOf(again, tree);
  const alone = { command, below: [], above: ancestorsOf(command.process, tree).map(keyOf) };
  return command.total >= figure * CAUSE_SHARE ? alone : (loopChoice(tree, figure) ?? alone);
}

/** The processes of the run of `unit` among those of `standing`, as a tree. */
function treeOf(unit: string, standing: Standing): Tree {
  const processes = standing.processes.filter((process) => process.unit === unit);
  const byPid = new Map(processes.map((process) => [process.pid, process]));
  return { ...standing, processes, byPid, children: Map.groupBy(processes, ({ ppid }) => ppid) };
}

/** The nearest ancestor of `command` in `tree` that may be stopped and was above a command the hold stopped, unless `command` is one of those stopped: a process that outlives its stop is not its parent's fault. */
function aboveAStop(command: RunProcess, tree: Tree): RunProcess | undefined {
  if (tree.stopped.has(keyOf(command))) return undefined;
  return ancestorsOf(command, tree).find((ancestor) => ancestor.unread !== true && tree.aboveStopped.has(keyOf(ancestor)) && !tree.tallyOf(ancestor).guarded);
}

/** The loop of `tree` with the smallest tree total, with what runs below it, or null when none has the share of the run's `figure`. */
function loopChoice(tree: Tree, figure: number): Choice | null {
  const [smallest] = tree.processes.filter((process) => isLoop(process, tree, figure)).toSorted((a, b) => treeTotal(a, tree) - treeTotal(b, tree));
  return smallest === undefined ? null : wholeOf(smallest, tree);
}

/** The choice of `process` with all that runs below it in `tree`, its figure that of its tree. */
function wholeOf(process: RunProcess, tree: Tree): Choice {
  const command = { process: tree.tallyOf(process).process, total: treeTotal(process, tree) };
  return { command, below: descendantsOf(process, tree), above: ancestorsOf(process, tree).map(keyOf) };
}

/**
 * Whether `process` of `tree` is a loop, the source of the run's bytes through successive children: it may be stopped and is not unread, its tree has at least {@link CAUSE_SHARE} of the run's `figure`, an ended child of it moved something, and no
 * single child, ended or living, has that share of its tree. So a shell whose one heavy command has ended is none.
 */
function isLoop(process: RunProcess, tree: Tree, figure: number): boolean {
  const { guarded, endedMax } = tree.tallyOf(process);
  if (guarded || endedMax === 0 || process.unread === true) return false;
  const total = treeTotal(process, tree);
  const largest = Math.max(endedMax, ...(tree.children.get(process.pid) ?? []).map((child) => treeTotal(child, tree)));
  return total >= figure * CAUSE_SHARE && largest < total * CAUSE_SHARE;
}

/** What `process` and all below it in `tree` added up to, their ended children included. */
function treeTotal(process: RunProcess, tree: Tree): number {
  return [process, ...descendantsOf(process, tree)].reduce((sum, each) => sum + tree.tallyOf(each).total + tree.tallyOf(each).endedSum, 0);
}

/** The processes below `process` in `tree`, parents before their children. */
function descendantsOf(process: RunProcess, tree: Tree): RunProcess[] {
  return (tree.children.get(process.pid) ?? []).flatMap((child) => [child, ...descendantsOf(child, tree)]);
}

/** The ancestors of `process` in `tree`, nearest first. */
function ancestorsOf(process: RunProcess, tree: Tree): RunProcess[] {
  const ancestors: RunProcess[] = [];
  for (let parent = tree.byPid.get(process.ppid); parent !== undefined; parent = tree.byPid.get(parent.ppid)) ancestors.push(parent);
  return ancestors;
}
