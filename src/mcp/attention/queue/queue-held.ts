// @ts-check
/**
 * `needs_attention`'s queue-held item (HEY-297): slots are free, runs are queued and none of them can start. On 2026-12-22 a host stood idle with 8 runs queued and 2 of 3 slots free, and nothing said so: the board's "starts nothing
 * it could" item counts only runs that are startable. The item names the file that holds the most queued runs, or, when no run waits on a file, the ticket that blocks the most. PURE.
 */
import { overlapWait } from "../../../ticket-mode/board-view/file-holds/overlap-hold.ts";
import { repositoryPath } from "../../../ticket-mode/board-view/file-holds/overlap-hold/counted-paths.ts";
import { fileWaits, reservedBy } from "../../../ticket-mode/board-view/file-holds/overlap-reserve.ts";
import { runActions } from "../../../ticket-mode/board-view/pull-status-and-notes/run-actions.ts";
import { waitsOn } from "../../../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import type { ViewEntry } from "../../../ticket-mode/board-view/view-types-and-filters.ts";
import type { HealthRead, QueueRead } from "../../board/board-reads.types.ts";
import type { AttentionItem } from "../../needs-attention.types.ts";
import type { Cause, Held } from "./queue-held.types.ts";

/** How long the board stands idle on held work before it is listed: the ticket's 10 minutes. */
export const QUEUE_HELD_MINUTES = 10;
const MINUTE_MS = 60_000;

/** `count` of the noun `one`, such as "2 slots". PURE. */
const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;

/**
 * The one item of a board that has stood idle on held work for {@link QUEUE_HELD_MINUTES} or longer by `health`'s figures (`idleHeldForMs`), or none. A paused board has none, and neither has one that holds on purpose, for which
 * the figure is null. An older board serves no figure and has none. PURE.
 * @param queue the queue read
 * @param health the health read, or null when it could not be read
 */
export function queueHeldItems(queue: Pick<QueueRead, "entries" | "paused">, health: HealthRead | null): AttentionItem[] {
  const figures = health?.figures;
  const heldMs = figures?.runs.idleHeldForMs ?? null;
  if (!figures || !isLongHeld(heldMs) || queue.paused === true) return [];
  const queued = queue.entries.filter(({ phase }) => phase === "queued");
  const { freeSlots } = figures.runs;
  if (freeSlots === 0 || queued.length === 0) return [];
  const cause = fileCause(queued, queue.entries) ?? blockerCause(queued, queue.entries);
  const lead = `${counted(freeSlots, "slot")} ${freeSlots === 1 ? "is" : "are"} free and none of ${counted(queued.length, "queued run")} can start, for ${Math.round(heldMs / MINUTE_MS)} min`;
  return [{ kind: "queue-held", key: null, since: figures.at - heldMs, reason: cause.words === "" ? lead : `${lead}: ${cause.words}`, act: cause.act }];
}

/** Whether the board's figure, `heldMs`, says it has stood idle long enough to be listed. PURE. */
const isLongHeld = (heldMs: number | null): heldMs is number => typeof heldMs === "number" && heldMs >= QUEUE_HELD_MINUTES * MINUTE_MS;

/** The file most of the `queued` runs wait on, with who has it and what to do; null when no run waits on a file. `entries` is the queue. PURE. */
function fileCause(queued: readonly ViewEntry[], entries: readonly ViewEntry[]): Cause | null {
  const top = largest(runsByPath(queued, entries));
  if (top === null) return null;
  const [path, runs] = top;
  const holder = holderOf(path, runs, entries);
  return { words: `${repositoryPath(path)[1]} holds ${runs.length} of them (${holder} has it)`, act: startAct(runs.map(({ entry }) => entry), entries, holder) };
}
/**
 * The distinct files a queued run waits on.
 * @param run the queued run
 * PURE.
 */
const pathsOf = (run: Held): Set<string> => new Set(run.waits.map((wait) => wait.path));

/**
 * The queued runs under each file they wait on.
 * @param queued the runs that are queued
 * @param entries the queue
 * PURE.
 */
function runsByPath(queued: readonly ViewEntry[], entries: readonly ViewEntry[]): Map<string, Held[]> {
  const byPath = new Map<string, Held[]>();
  for (const entry of queued) {
    const run = { entry, waits: fileWaits(entry, entries) };
    for (const path of pathsOf(run)) byPath.set(path, [...(byPath.get(path) ?? []), run]);
  }
  return byPath;
}

/** The name with the most members in `groups`, the first by name of a tie, with its members, or null when there is no group. PURE. */
function largest<T>(groups: ReadonlyMap<string, readonly T[]>): readonly [string, readonly T[]] | null {
  return [...groups].toSorted(([a, first], [b, second]) => second.length - first.length || a.localeCompare(b))[0] ?? null;
}

/** Who has the file `path` that `runs` wait on: a holder that is not queued itself, since a queued one only has it reserved, else the first named. `entries` is the queue. PURE. */
function holderOf(path: string, runs: readonly Held[], entries: readonly ViewEntry[]): string {
  const holders = runs.flatMap(({ waits }) => waits.filter((wait) => wait.path === path).map(({ holder }) => holder));
  const isQueued = (key: string): boolean => entries.some((entry) => entry.ticket.key === key && entry.phase === "queued");
  return holders.find((key) => !isQueued(key)) ?? holders[0] ?? "";
}

/** Start anyway for the oldest of `runs`, held by the run `holder`, that it can start; else the wait for the ticket that blocks the oldest, or for `holder`. `entries` is the queue. PURE. */
function startAct(runs: readonly ViewEntry[], entries: readonly ViewEntry[], holder: string): string {
  const oldest = runs.toSorted((a, b) => (a.queuedAt ?? 0) - (b.queuedAt ?? 0));
  const startable = oldest.find((entry) => runActions(entry, undefined, entries).includes("start-anyway"));
  if (startable !== undefined) return `start_anyway(key: "${startable.ticket.key}", reason: "<why it may run beside ${holder}>", confirm: true)`;
  const blocker = oldest.flatMap((entry) => waitsOn(entry, entries))[0]?.key ?? holder;
  return `no board action: wait for ${blocker}`;
}

/** The ticket that blocks the most of the `queued` runs and what to do ({@link startAct}); no words when none is named. `entries` is the queue. PURE. */
function blockerCause(queued: readonly ViewEntry[], entries: readonly ViewEntry[]): Cause {
  const byKey = new Map<string, ViewEntry[]>();
  for (const entry of queued) {
    for (const key of blockersOf(entry, entries)) byKey.set(key, [...(byKey.get(key) ?? []), entry]);
  }
  const top = largest(byKey);
  if (top === null) return { words: "", act: "board_status says what holds each queued run" };
  const [key, runs] = top;
  return { words: `${key} blocks ${runs.length} of them`, act: startAct(runs, entries, key) };
}

/** The tickets that keep the queued run `entry` from starting: its blockers, and the run its overlap or reservation wait names. `entries` is the queue. PURE. */
function blockersOf(entry: ViewEntry, entries: readonly ViewEntry[]): ReadonlySet<string> {
  const keys = [...waitsOn(entry, entries).map(({ key }) => key), overlapWait(entry, entries)?.key, reservedBy(entry, entries)?.key];
  return new Set(keys.filter((key) => key !== undefined));
}
