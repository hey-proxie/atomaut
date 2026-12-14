/**
 * module: whether a ticket-mode worktree is still its ticket's, read from the board's queue -- the prune's hold on it (HEY-84)
 *
 * A TICKET'S TREE CARRIES NO `.a11y-owner` STAMP AND NO ROW CLAIM, so the prune's activity window was its only guard, and that window times git
 * activity, not a worker: on 2026-12-14 the hourly run removed the tree of a worker that was running a benchmark. The board's queue is the record
 * that knows a ticket is queued, running or in review, and a later round of it resumes its worker in the same folder. So a ticket's tree is held
 * from queue to settlement, and a run that is live holds it whatever the tracker says. A finished run whose ticket the board completed itself is
 * over too: the board stops reading that ticket, so the state it last read can stay unsettled for good.
 *
 * ONLY NODE BUILTINS AND TYPES ARE IMPORTED, so `prune-worktrees.ts`, which `row-claim.ts` loads before `pnpm install` (#1373), can import it.
 */
import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import type { Entry } from "./queue/queue-entries-and-outcomes.ts";

/** Why the tree at a path is held, or null when this hold has nothing to say about it. */
export type TicketHold = (path: string) => string | null;

/** The queue's entries, or why they could not be read. "Could not read" is never "no entries". */
type QueueRead = Readonly<{ entries: readonly Entry[] }> | Readonly<{ unreadable: string }>;

/** When a ticket is over: the tracker states `settled` it ends in, and `isLive`, whether an entry's run is running. */
type Rules = Readonly<{ settled: ReadonlySet<string>; isLive: (entry: Entry) => boolean }>;

/**
 * The hold over the trees under `worktreeRoot` (`<root>/<ticket>/<repo>`), from the queue file at `queuePath`, read ONCE, when this is built.
 * The other `rules` say when a ticket is over. A missing queue file holds nothing, because ticket mode has never run here; one that cannot be read
 * holds every tree under the root.
 */
export function ticketWorktreeHold({ worktreeRoot, queuePath, ...rules }: Rules & Readonly<{ worktreeRoot: string; queuePath: string }>): TicketHold {
  const queue = readQueue(queuePath);
  const root = resolved(worktreeRoot);
  return (path) => {
    const key = ticketOf(root, resolved(path));
    if (key === null) return null;
    if ("unreadable" in queue) return `${path} is kept: the board's queue ${queuePath} could not be read (${queue.unreadable}), so no ticket's tree can be ruled out`;
    return entryHold(path, queue.entries.find(({ ticket }) => ticket.key === key), rules);
  };
}

/** Why the `entry` of the ticket whose folder holds `path` keeps it, by the `rules`: null when there is none, or its ticket is over. PURE over `isLive`. */
function entryHold(path: string, entry: Entry | undefined, rules: Rules): string | null {
  if (entry === undefined || isOver(entry, rules)) return null;
  const state = entry.trackerState ?? "not read yet";
  return `${path} is kept: ticket ${entry.ticket.key} is on the board's queue (phase ${entry.phase}, tracker state ${state}), and its worker runs or resumes here`;
}

/** Whether nothing of `entry` is left to run: its run is not live by `isLive`, and its ticket's state is one of `settled` or the board closed it. */
const isOver = (entry: Entry, { settled, isLive }: Rules): boolean => !isLive(entry) && (settled.has(entry.trackerState ?? "") || closedAfterRun(entry));

/** Whether the board completed the ticket (`closedByBoard`) and the run is finished by its `phase`: a run queued again is to work again. */
const closedAfterRun = ({ phase, closedByBoard }: Entry): boolean => phase === "finished" && closedByBoard === true;

/** The ticket whose folder holds `path`: its first segment under `root`, or null for the root itself and anything outside it. PURE. */
function ticketOf(root: string, path: string): string | null {
  const under = relative(root, path);
  const [first] = under.split(sep);
  return first === "" || first === ".." || isAbsolute(under) ? null : first;
}

/** `path` with its links followed, as git names a worktree; a path that is not there stays as it was written. */
function resolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The entries of the queue file at `path`: none when there is no file, and why not when it cannot be read as a queue. */
function readQueue(path: string): QueueRead {
  try {
    return queueIn(readFileSync(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { entries: [] };
    return { unreadable: String((error as Error).message).split("\n")[0] };
  }
}

/** The entries `text` holds, or why it is not a queue. Every entry names its ticket, or which tree it keeps is unknown. Throws on text that is not JSON. */
function queueIn(text: string): QueueRead {
  const { entries } = JSON.parse(text) as { entries?: unknown };
  const isQueue = Array.isArray(entries) && entries.every((entry) => typeof entry?.ticket?.key === "string");
  return isQueue ? { entries: entries as Entry[] } : { unreadable: "it is not a list of tickets' entries" };
}
