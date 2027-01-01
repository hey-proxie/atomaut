/**
 * `tickets/retro-events.jsonl` (HEY-440): the run log keeps 200 events a ticket and 50 tickets that left the board, so the pass copies what `retro` needs from it into a file of its own, kept {@link DAYS_KEPT} days, and adds what the log does
 * not say: a run standing at a dialog, a wait its worker declared, the files a wait on files is about, and the read notice of a disk search.
 *
 * A pass that finds nothing new writes nothing, a line is written once across restarts, and a write that fails is said once and never stops the pass.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { attempt, messageOf } from "../../lib/attempt.ts";
import { claimOf, holderClaimOf } from "../board-view/file-holds/overlap-hold/claims.ts";
import { sharedPaths } from "../board-view/file-holds/overlap-hold/path-overlap.ts";
import { waitTarget } from "../board-view/waits/long-waits.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { type Entry, isLive, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { Held, HeldAct, RetroEvent, RetroLine, RetroRecord, Seen } from "./record.types.ts";

export const DAY_MS = 86_400_000;
export const DAYS_KEPT = 35;

/** The kinds of the run log that are copied. */
const COPIED: ReadonlySet<RunEvent["kind"]> = new Set<RunEvent["kind"]>(["queued", "requeued", "started", "planned", "round", "wake", "resumed", "pr-opened", "merged", "finished", "command-stopped"]);

/** What a worker declared it waits on, as the figures know it. */
const WAITS_ON: Readonly<Record<string, "job" | "ticket">> = { fleetJob: "job", fleetLease: "job", fleetFree: "job", ticket: "ticket" };

const HELD = new WeakMap<PoolContext, Held>();
/** The reason last said for a failure, apart from {@link HELD}, which a record that cannot be read never fills. */
const SAID = new WeakMap<PoolContext, string | null>();

export const retroEventsPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "retro-events.jsonl");

/**
 * Keep what the pass of `context` saw of `queue` at `at`.
 * @param context the pool whose state directory keeps the record
 * @param queue the queue as the pass left it
 * @param at the pass's time
 */
export function noteRetro(context: PoolContext, queue: Queue, at: number): void {
  keeping(context, (held) => {
    write(context, held, { events: [...copiedEvents(queue), ...declaredWaits(queue), ...fileWaits(queue), ...heldPrompts(held, queue, at)], now: at });
    Object.assign(held, { atDialog: new Set(waitingRuns(queue).map(({ ticket }) => ticket.key)) });
  });
}

/** Keep that the board of `context` told the run scoped under `unit` that it stalls the disk. A run the queue does not name is kept nowhere. */
export function noteDiskSearch(context: PoolContext, unit: string): void {
  const now = context.now();
  const members = context.store.get().entries.filter((entry) => isLive(entry) && runUnitName(entry.batch ?? entry.ticket.key) === unit);
  keeping(context, (held) => write(context, held, { events: members.map((entry) => eventOf(entry, { kind: "disk-search", at: now })), now }));
}

const eventOf = (entry: Entry, event: Pick<RetroEvent, "kind" | "at" | "on" | "holder" | "paths">): RetroEvent => ({ ticket: entry.ticket.key, repos: entry.repos, ...event });

/** Do `act` on the record of `context`, and say a failure once for each reason. */
function keeping(context: PoolContext, act: HeldAct): void {
  if (!existsSync(context.settings.stateDir)) return;
  const done = attempt(() => act(heldOf(context)));
  const why = done.ok ? null : messageOf(done.error).split("\n", 1)[0];
  if (why !== null && why !== SAID.get(context)) log(`the record retro reads cannot be kept, so this is not in it: ${why}`);
  SAID.set(context, why);
}

function heldOf(context: PoolContext): Held {
  const known = HELD.get(context);
  if (known !== undefined) return known;
  const { begun, events } = loadRetroRecord(context.settings.stateDir);
  const lastDialog = new Map(events.filter(({ kind }) => kind === "held-prompt").map(({ ticket, at }) => [ticket, at]));
  const held: Held = { keys: new Set(events.map(keyOf)), begun, oldest: oldestOf(events), atDialog: null, lastDialog };
  HELD.set(context, held);
  return held;
}

/** The record in the file of `stateDirectory`, empty when there is none, a line that cannot be read left out. THROWS when the file is there and cannot be read. */
export function loadRetroRecord(stateDirectory: string): RetroRecord {
  const read = attempt(() => readFileSync(retroEventsPath(stateDirectory), "utf8"));
  if (!read.ok) return noRecord(read.error);
  const lines = read.value.split("\n").flatMap(lineOf);
  const begun = lines.find((line) => line.kind === "begun")?.at ?? null;
  return { begun, events: lines.filter((line): line is RetroEvent => line.kind !== "begun") };
}

function noRecord(error: unknown): RetroRecord {
  if ((error as NodeJS.ErrnoException).code === "ENOENT") return { begun: null, events: [] };
  throw error;
}

function lineOf(text: string): RetroLine[] {
  const parsed = attempt(() => JSON.parse(text) as RetroLine);
  return parsed.ok && typeof parsed.value?.kind === "string" && Number.isFinite(parsed.value.at) ? [parsed.value] : [];
}

/** What makes two lines the same `event`. PURE. */
const keyOf = (event: RetroEvent): string => [event.ticket, event.kind, event.at, event.url ?? event.on ?? event.holder ?? ""].join("|");

const oldestOf = (events: readonly RetroEvent[]): number => Math.min(Infinity, ...events.map(({ at }) => at));

const linesOf = (lines: readonly RetroLine[]): string => lines.map((line) => `${JSON.stringify(line)}\n`).join("");

/** Append the `events` seen at `now` that the record `held` of `context` lacks, and drop what is older than it keeps. */
function write(context: PoolContext, held: Held, { events, now }: Seen): void {
  const cutoff = now - DAYS_KEPT * DAY_MS;
  const wanted = events.filter((event) => event.at >= cutoff && !held.keys.has(keyOf(event)));
  const byKey = new Map(wanted.map((event) => [keyOf(event), event]));
  const fresh = byKey.values().toArray();
  if (held.begun === null || fresh.length > 0) append(context.settings.stateDir, held, { events: fresh, now });
  if (held.oldest < cutoff - DAY_MS) prune(context.settings.stateDir, held, cutoff);
}

function append(stateDirectory: string, held: Held, { events, now }: Seen): void {
  const path = retroEventsPath(stateDirectory);
  mkdirSync(dirname(path), { recursive: true });
  const header: RetroLine[] = held.begun === null ? [{ kind: "begun", at: now }] : [];
  appendFileSync(path, linesOf([...header, ...events]));
  const written = new Set(events.map(keyOf));
  Object.assign(held, { begun: held.begun ?? now, keys: held.keys.union(written), oldest: Math.min(held.oldest, oldestOf(events)) });
}

/** Write the record of `stateDirectory` whole again without what is older than `cutoff`, and keep `held` to it. */
function prune(stateDirectory: string, held: Held, cutoff: number): void {
  const { begun, events } = loadRetroRecord(stateDirectory);
  const kept = events.filter(({ at }) => at >= cutoff);
  const path = retroEventsPath(stateDirectory);
  writeFileSync(`${path}.next`, linesOf([{ kind: "begun", at: begun === null ? cutoff : begun }, ...kept]));
  renameSync(`${path}.next`, path);
  Object.assign(held, { keys: new Set(kept.map(keyOf)), oldest: oldestOf(kept) });
}

/** The lines the run logs of `queue` hold. PURE. */
function copiedEvents(queue: Queue): RetroEvent[] {
  const repos = new Map(queue.entries.map((entry) => [entry.ticket.key, entry.repos]));
  return Object.entries(queue.runLog ?? {}).flatMap(([ticket, events]) => events.filter(({ kind }) => COPIED.has(kind)).map((event) => copyOf(event, ticket, repos.get(ticket) ?? [])));
}

/** The line of the run log's `event` of `ticket`, working in `repos`. PURE. */
function copyOf(event: RunEvent, ticket: string, repos: readonly string[]): RetroEvent {
  const url = event.kind === "pr-opened" || event.kind === "merged" ? { url: event.url } : {};
  const refused = event.kind === "wake" && !event.accepted ? { refused: true as const } : {};
  const why = event.kind === "requeued" ? { why: event.why } : {};
  return { at: event.at, ticket, repos, kind: event.kind as RetroEvent["kind"], ...url, ...refused, ...why };
}

/** The waits the live runs of `queue` have declared, each begun when its worker wrote it. PURE. */
function declaredWaits(queue: Queue): RetroEvent[] {
  return queue.entries.filter(isLive).flatMap((entry) => {
    const note = entry.working;
    if (note?.waits === undefined || note.woke !== undefined) return [];
    const on = new Set(note.waits.flatMap(({ kind }) => WAITS_ON[kind] ?? []));
    return [...on].map((each) => eventOf(entry, { kind: "wait", at: note.at, on: each }));
  });
}

/** The queued runs of `queue` that wait on another run's files, with the paths the two share. PURE. */
function fileWaits(queue: Queue): RetroEvent[] {
  return queue.entries.flatMap((entry) => {
    const since = entry.waitSince;
    const target = since === undefined ? null : waitTarget(entry, queue.entries);
    if (since === undefined || target?.kind !== "files" || since.on !== target.key) return [];
    const paths = pathsShared(entry, queue.entries.find(({ ticket }) => ticket.key === target.key));
    return eventOf(entry, { kind: "files-wait", at: since.since, holder: target.key, paths });
  });
}

/** The paths `waiting` and `holder` share, or the repository either claims whole. PURE. */
function pathsShared(waiting: Entry, holder: Entry | undefined): readonly string[] {
  if (holder === undefined) return [];
  const mine = claimOf(waiting);
  const theirs = holderClaimOf(holder);
  const whole = mine.repoWide ?? theirs.repoWide;
  return whole === null ? sharedPaths(mine.paths, theirs.paths) : [whole];
}

const isNotedSinceStart = (held: Held, { ticket, startedAt = Infinity }: Entry): boolean => (held.lastDialog.get(ticket.key) ?? -Infinity) >= startedAt;

const waitingRuns = (queue: Queue): Entry[] => queue.entries.filter((entry) => isLive(entry) && entry.waiting === true);

/**
 * The live runs of `queue` that began to stand at a dialog since the pass before, seen at `at`. A restart notes none again that `held` already holds of the run's present start.
 */
function heldPrompts(held: Held, queue: Queue, at: number): RetroEvent[] {
  const isNoted = (entry: Entry): boolean => held.atDialog?.has(entry.ticket.key) ?? isNotedSinceStart(held, entry);
  return waitingRuns(queue).filter((entry) => !isNoted(entry)).map((entry) => eventOf(entry, { kind: "held-prompt", at }));
}
