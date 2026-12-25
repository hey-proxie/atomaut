/**
 * What the event queue says this tick, for a host whose events come from a webhook: the events read, whether the receiver is alive, and the repositories whose dated wait came due.
 */
import { readFileSync } from "node:fs";
import { EVENT_QUEUE_ENTRY, stateEntryPath } from "../host/host-config.ts";
import type { HostConfig } from "../host/host-config.types.ts";
import { ackThrough, changedRepos, readNewEvents, scopesOf, type ReadResult, type Scope } from "../events/event-queue.ts";
import { dueRepos, readDueIndex } from "../readings/due-index.ts";
import { HEARTBEAT_MAX_AGE_SECONDS, heartbeatAgeSeconds } from "../events/event-heartbeat.ts";
import type { TickEvents } from "../ticks/tick-snapshot.ts";
import { whatGhSaid } from "./tick-error-text.ts";

/** The due-index the gate writes (`due-index.ts`), and beside it the time the last webhook tick looked at it, in ms. */
export const DUE_INDEX_ENTRY = "due-index.json";
export const DUE_TICK_ENTRY = "due-index.last-tick";

type EventsTick = { events: TickEvents; say: string; ack: () => string | null; scopes: Scope[] | null; };

type EventsReading = { host: HostConfig; repos: string[]; nowMs: number; read: ReadResult; cursorPath: string; age: number | null; reconcileEverySeconds: number; };

/**
 * (agent-org#981) WHAT THE EVENT QUEUE SAYS THIS TICK, for a host whose `events.source` is `webhook`; null for `poll` or no block, which passes no `events` and is today's behaviour.
 * Events are read and handed over even when the receiver looks dead (the probes then cover them; the cursor still moves). An event that names no repository, or a queue line that did not
 * parse, cannot say WHICH repository moved, so it names all of them: fail towards reading. `ack` is for the caller to run only AFTER the generations are written (agent-org#979).
 * `scopes` is what the gate is told about (see `handOverScopes`); the repositories whose dated wait came due are added to `changed`.
 * Scopes are trusted only from a live receiver that lost nothing: a dead one delivers no events, so an empty list would say that nothing changed.
 * @param options what the tick knows: the host, its repositories and the time
 * @param options.host the host whose event queue is read
 * @param options.repos the repositories the snapshot covers
 * @param options.nowMs the time of this tick, in ms
 */
export function eventsForTick({ host, repos, nowMs }: { host: HostConfig; repos: string[]; nowMs: number; }): { events: TickEvents; say: string; ack: () => string | null; scopes: Scope[] | null; } | null {
  const declared = host.events;
  if (declared === undefined || declared.source !== "webhook") return null;
  const queuePath = stateEntryPath(EVENT_QUEUE_ENTRY, { host, home: host.home });
  const cursorPath = `${queuePath}.cursor`;
  const age = heartbeatAgeSeconds(`${queuePath}.alive`, nowMs);
  const reconcileEverySeconds = declared.reconcileMinutes * 60;
  const read = readQueueOrFailure({ queuePath, cursorPath });
  if ("failure" in read) return unreadableQueueTick({ reconcileEverySeconds, failure: read.failure });
  return eventsTickOf({ host, repos, nowMs, read, cursorPath, age, reconcileEverySeconds });
}

function readQueueOrFailure({ queuePath, cursorPath }: { queuePath: string; cursorPath: string; }): ReadResult | { failure: string } {
  try {
    return readNewEvents({ queuePath, cursorPath });
  } catch (err) {
    return { failure: whatGhSaid(err) };
  }
}

function unreadableQueueTick({ reconcileEverySeconds, failure }: { reconcileEverySeconds: number; failure: string; }): EventsTick {
  return { events: { changed: new Set(), healthy: false, reconcileEverySeconds }, say: unhealthySay(`queue unreadable: ${failure}`), ack: () => null, scopes: null };
}

function eventsTickOf(reading: EventsReading): EventsTick {
  const healthy = reading.age !== null && reading.age < HEARTBEAT_MAX_AGE_SECONDS;
  const everything = reading.read.unreadable > 0 || reading.read.events.some((event) => typeof event.repo !== "string" || event.repo === "");
  const due = dueRepositories(reading);
  return {
    events: { changed: new Set([...(everything ? reading.repos : changedRepos(reading.read.events)), ...due]), healthy, reconcileEverySeconds: reading.reconcileEverySeconds },
    say: (healthy ? eventsSayOf(reading.read.events, reading.nowMs) : unhealthySay(heartbeatSay(reading.age))) + dueNoteOf(due),
    ack: () => ackIfConsumed(reading),
    scopes: healthy && !everything ? scopesOf(reading.read.events) : null,
  };
}

function eventsSayOf(events: ReadResult["events"], nowMs: number): string {
  const stamps = events.map((event) => Date.parse(event.receivedAt)).filter((at) => !Number.isNaN(at));
  const waited = stamps.length === 0 ? "" : `, oldest event waited ${Math.max(0, Math.floor((nowMs - Math.min(...stamps)) / 1000))}s`;
  const count = events.length;
  return count === 0 ? "EVENTS no events" : `EVENTS ${count} event${count === 1 ? "" : "s"}${waited}`;
}

function dueNoteOf(due: string[]): string {
  return due.length === 0 ? "" : `; due ${due.join(", ")}`;
}

function heartbeatSay(age: number | null): string {
  return age === null ? "heartbeat absent" : `heartbeat ${age}s`;
}

function unhealthySay(why: string): string {
  return `EVENTS UNHEALTHY (${why}), probes run`;
}

function ackIfConsumed(reading: EventsReading): string | null {
  const consumed = reading.read.events.length + reading.read.unreadable > 0;
  return consumed ? ackCursor(reading) : null;
}

function ackCursor({ cursorPath, read }: EventsReading): string | null {
  try {
    ackThrough({ cursorPath, through: read.through, inode: read.inode });
    return null;
  } catch (err) {
    return `EVENTS cursor not moved (${whatGhSaid(err)}): the events are read again next tick`;
  }
}

/**
 * The declared repositories with a dated wait that came due since the previous tick. A corrupt index says nothing about what passed, so every declared repository is due.
 * @param options what the tick knows: the host, its repositories and the time
 * @param options.host the host whose due-index is read
 * @param options.repos the declared repositories
 * @param options.nowMs the time of this tick, in ms
 */
function dueRepositories({ host, repos, nowMs }: { host: HostConfig; repos: string[]; nowMs: number; }): string[] {
  const read = readDueIndex(stateEntryPath(DUE_INDEX_ENTRY, { host, home: host.home }));
  if (read.status === "corrupt") return repos;
  return dueRepos({ index: read.index, afterMs: previousTickMs(host), nowMs }).filter((repo) => repos.includes(repo));
}

/**
 * The time the previous webhook tick looked at the due-index, or null for the first tick and for a file that is not a whole number of ms. Null counts every passed instant once: fail towards reading.
 * @param host the host whose tick record is read
 */
function previousTickMs(host: HostConfig): number | null {
  try {
    const at = Number(readFileSync(stateEntryPath(DUE_TICK_ENTRY, { host, home: host.home }), "utf8").trim());
    return Number.isSafeInteger(at) ? at : null;
  } catch {
    return null;
  }
}
