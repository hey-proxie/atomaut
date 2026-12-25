// @ts-check
/**
 * The background commands of the runs (HEY-367), as their processes show them: which tree is which command, whether it only waits on purpose, and what the worker is told of one that stands still. PURE.
 *
 * Claude Code starts a Bash command as a direct child of the agent, with stdout and stderr on `.../tasks/<id>.output`, and `<id>` is the background task the worker and the transcript know it by. So a command's ROOT is a process
 * whose fd 1 or fd 2 links to such a file and whose parent's does not, and its tree is every descendant by parent pid, whatever scope it is in. A process that left that tree and still writes to the file is a second root of
 * the same command, so it is never judged on its own beside what it helps.
 */
import { basename } from "node:path";
import { groupBy } from "../../lib/group-by.ts";
import { WATCH_SCRIPT } from "../../suite-slots/suite-slots.ts";
import { doesDriveFleet } from "../host-pressure/fleet-drivers.ts";
import { clip } from "../host-pressure/hold.ts";
import type { RunProcess } from "../host-pressure/run-processes.types.ts";

/** A process with what its stdout and stderr lead to: the targets of its fd 1 and fd 2 that could be read. */
export type Linked = Readonly<{ process: RunProcess; links: readonly string[] }>;

/** One command: the id of its background task, its first root, every process of its trees, that root first, and whether a process of it is unknown to the board. */
export type Command = Readonly<{ task: string; root: RunProcess; tree: readonly Linked[]; unknown: boolean }>;

/** What tells a wait that is meant from a hang: the client of the fleet, and whether a process waits for a suite slot. */
export type Purposes = Readonly<{ fleetCommand: readonly string[]; waitsForSlot: (process: RunProcess) => boolean }>;

const OUTPUT_FILE = /\/tasks\/([\w-]+)\.output$/;
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
/** Programs that only pass another's output on. Claude Code's shell runs `grep` as `ugrep`. */
const FILTERS = new Set(["tail", "head", "cat", "tee", "grep", "egrep", "fgrep", "ugrep", "rg", "sed", "awk", "gawk", "mawk", "cut", "tr", "sort", "uniq", "wc", "jq"]);
/** What Claude Code's `bash -c` line holds of the command it was asked to run, between its preamble and the record of the directory. */
const ASKED = /&& eval '(.*)'(?: \\?< \/dev\/null)? && pwd -P >\|/s;
const WAITERS = new Set(["sleep", "flock"]);
const FOLLOWS = /^(?:-[A-Za-z0-9]*[fF]|--follow)/;
const BUDGET_VERBS = new Set(["run", "acquire"]);
const GROUPS_SHOWN = 5;

/** How the message and the run's log name the background task `task`: what says the worker was told of it. */
export const taskMarker = (task: string): string => `(background task ${task})`;

/** The background task whose output file `links` leads to, or null. */
const taskOf = (links: readonly string[]): string | null => links.map((link) => OUTPUT_FILE.exec(link)?.[1]).find((id) => id !== undefined) ?? null;

/** The commands among `processes`, which are one run's. The watcher of a suite slot, and everything below it, is no part of one. */
export function commandsOf(processes: readonly Linked[]): Command[] {
  const byPid = new Map(processes.map((each) => [each.process.pid, each]));
  const children = groupBy(processes.filter((each) => !isSlotWatcher(each.process)), (each) => each.process.ppid);
  const roots = processes.flatMap((each) => {
    const task = taskOf(each.links);
    const parent = byPid.get(each.process.ppid);
    return task === null || isSlotWatcher(each.process) || taskOf(parent?.links ?? []) === task ? [] : [{ task, root: each }];
  });
  const unknown = unknownIn(processes, byPid);
  const found = [...groupBy(roots, ({ task }) => task)].map(([task, own]) => commandOf(task, own.map(({ root }) => root), children));
  return found.map((command) => ({ ...command, unknown: unknown(command.tree) }));
}

/** Whether a command's tree holds what the board may not know, among `processes`, which `byPid` finds: an unread process in the tree or above one of it, or an unread one anywhere whose parent is not known. */
function unknownIn(processes: readonly Linked[], byPid: ReadonlyMap<number, Linked>): (tree: readonly Linked[]) => boolean {
  const unplaced = processes.some(({ process }) => process.unread === true && process.ppid === 0);
  const hidden = ({ process }: Linked): boolean => process.unread === true || byPid.get(process.ppid)?.process.unread === true;
  return (tree) => unplaced || tree.some(hidden);
}

/** The command of `task`, whose `roots` are followed through `children`: the root that started first is what it is named by. */
function commandOf(task: string, roots: readonly Linked[], children: ReadonlyMap<number, readonly Linked[]>): Omit<Command, "unknown"> {
  const ordered = [...roots].sort((one, other) => one.process.started - other.process.started);
  return { task, root: ordered[0]!.process, tree: ordered.flatMap((root) => treeOf(root, children)) };
}

const isSlotWatcher = (process: RunProcess): boolean => process.argv.some((arg) => arg.includes(WATCH_SCRIPT));

/** `root` and every process below it in `children`, nearest first. */
function treeOf(root: Linked, children: ReadonlyMap<number, readonly Linked[]>): Linked[] {
  const tree = [root];
  for (const each of tree) tree.push(...(children.get(each.process.pid) ?? []));
  return tree;
}

/** The CPU ticks a command's `tree` has used, those of the children it reaped included. */
export const ticksOf = ({ tree }: Command): number => tree.reduce((sum, { process }) => sum + process.cpuTicks + process.reapedTicks, 0);

/** The name of the program of `process`. A program that rewrote its command line into one argument is named by its first word. */
const programOf = (process: RunProcess): string => basename((process.argv[0] ?? process.command).split(" ")[0]!);

/**
 * Whether `command` waits on purpose: a process of its tree drives the fleet or is a local review, or every leaf that does more than pass output on is a wait (`sleep`, `flock`, a followed `tail`, a budget lease not yet given, a
 * suite slot not yet taken). ALL the leaves, because a hung test run may hold a `sleep` beside its browsers. `fleetCommand` is the fleet client's argv and `waitsForSlot` says which process waits for a suite slot.
 */
export function waitsOnPurpose(command: Command, { fleetCommand, waitsForSlot }: Purposes): boolean {
  if (command.tree.some(({ process }) => doesDriveFleet(process.argv, fleetCommand) || isLocalReview(process))) return true;
  const leaves = leavesOf(command);
  const working = leaves.filter((leaf) => !isFilter(leaf));
  return (working.length === 0 ? leaves : working).every((leaf) => isWait(leaf) || waitsForSlot(leaf));
}

/** The processes of a command's `tree` that have no child in it. */
function leavesOf({ tree }: Command): RunProcess[] {
  const parents = new Set(tree.map(({ process }) => process.ppid));
  return tree.map(({ process }) => process).filter((process) => !parents.has(process.pid));
}

const isLocalReview = ({ argv }: RunProcess): boolean => argv.some((arg) => arg === "ticket:review-local" || arg.endsWith("local-review-command.ts"));

const follows = ({ argv }: RunProcess): boolean => argv.slice(1).some((arg) => FOLLOWS.test(arg));

const isFilter = (process: RunProcess): boolean => FILTERS.has(programOf(process)) && !(programOf(process) === "tail" && follows(process));

/** Whether the program of `process` only waits. A `budget run` that is a leaf has no lease yet: the command it runs would be its child. */
function isWait(process: RunProcess): boolean {
  const program = programOf(process);
  return WAITERS.has(program) || (program === "tail" && follows(process)) || waitsForBudget(process);
}

const waitsForBudget = ({ argv }: RunProcess): boolean => argv.some((arg, at) => (arg === "budget" || arg.endsWith("budget-command.ts")) && BUDGET_VERBS.has(argv[at + 1] ?? ""));

/** The one line that tells a worker `command` has stood still since `since`, at `now`. */
export function messageFor(command: Command, { since, now }: Readonly<{ since: number; now: number }>): string {
  const from = `${new Date(since).toISOString().slice(11, 16)}Z`;
  const minutes = Math.floor((now - since) / 60_000);
  return `Your background command \`${nameOfCommand(command)}\` ${taskMarker(command.task)} has stood still since ${from} (${minutes} min): almost no CPU used and no new output. Still open: ${openChildren(command)}. `
    + "If it hangs, stop it, find out why and run it again. If it waits on purpose, carry on waiting. The board stopped nothing and will not say this again for this command.";
}

/** `text` on one line, with no control character. */
const oneLine = (text: string): string => text.replace(/[\s\p{Cc}]+/gu, " ").trim();

/** What a command is called: the first process of its `tree` below its `root` that is not a shell, else what the `root` shell was asked to run, because its command line begins with the preamble Claude Code writes. */
function nameOfCommand({ root, tree }: Command): string {
  const named = tree.slice(1).find(({ process }) => !SHELLS.has(programOf(process)))?.process;
  return clip(oneLine(named?.command ?? askedOf(root.command)));
}

/** What the shell whose command line is `line` was asked to run, with the quoting of its `eval` undone, else the whole `line`. */
const askedOf = (line: string): string => ASKED.exec(line)?.[1]!.replaceAll(`'"'"'`, "'") ?? line;

/** The open children of `command`, grouped by program. */
function openChildren(command: Command): string {
  const groups = [...groupBy(leavesOf(command), programOf)];
  const shown = groups.slice(0, GROUPS_SHOWN).map(([program, [first, ...others]]) => {
    const name = oneLine(program);
    return others.length === 0 ? `${name} (pid ${first!.pid})` : `${name} x${others.length + 1} (pid ${first!.pid} and others)`;
  });
  const more = groups.length - shown.length;
  return `${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}
