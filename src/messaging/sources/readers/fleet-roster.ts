/** What `fleet-watch`'s two files say about its workers: who is not ready and since when, and who is up or down, by name only. */
import { readFileSync, statSync } from "node:fs";

import type { CapturedWorker, FleetCaptures, FleetRoster, FleetRosterOptions, FleetStateReading, PathOption, RosterEntry, RosterSource } from "./fleet-roster.types.ts";

const MS_PER_MINUTE = 60_000;

/** `fleet-watch` stamps every answering worker with the poll's own clock and writes the file just after, so a worker that answered the last poll is within this of the write. */
const POLL_SLACK_MS = 2 * MS_PER_MINUTE;

/** `fleet-watch` runs hourly (`OnCalendar=*:47`): two missed firings and a margin is what a stopped watcher looks like (`watch/sources.ts`'s `FLEET_STATE_MAX_AGE_MS`, the same figure). */
export const FLEET_READING_MAX_AGE_MS = 130 * MS_PER_MINUTE;

/**
 * `worker-2` before `worker-10`: the order a person reads a list of numbered machines in.
 * @param a the first name to compare
 * @param b the second name to compare
 */
const byNumberedName = (a: string, b: string): number => a.localeCompare(b, "en", { numeric: true });

/**
 * Who `fleet-watch` last saw answer and who it did not, by NAME. **`fleet-watch-state.json` alone cannot say who is up**: it holds only the workers that
 * answered and were not ready (`advance` drops `ready`, `busy` and `unreachable`), so it is `{}` on a healthy fleet. The roster is
 * `fleet-captures-state.json`, which every answering worker is stamped into with the poll's clock (`seenAt`); a worker that did not answer keeps its
 * OLD stamp, so it is the one not within `POLL_SLACK_MS` of the file's write. Up is what answered and is not in the non-ready state; down is the rest of
 * the roster, an unreachable box included (it is down to the chairman whether or not fleet-watch calls that its resting state).
 *
 * **Both files must be fresh and the roster must be non-empty, else it THROWS**: "no worker is down" over a watcher that stopped, or over a roster nobody
 * is on, is the false all-clear this layer exists to refuse. A worker that has never answered since the roster began is not on it, and is not known.
 * Returns: `polledAt` is the OLDER of the two files' write times
 * @param options where the two files are, the clock, and how old a reading may be
 * @param options.statePath the state file `fleet-watch` writes
 * @param options.capturesPath the roster file that stamps every answering worker
 * @param options.now the clock, in epoch milliseconds
 * @param options.maxAgeMs how old the watcher's last write may be before it is refused
 */
export function readFleetRoster({ statePath, capturesPath, now, maxAgeMs = FLEET_READING_MAX_AGE_MS }: FleetRosterOptions): FleetRoster {
  const notReady = Object.keys(readFleetState({ path: statePath }).state);
  const captures = readCaptures(capturesPath);
  const wroteAt = statSync(capturesPath).mtimeMs;
  const polledAt = Math.min(wroteAt, statSync(statePath).mtimeMs);
  if (now - polledAt > maxAgeMs) throw new RangeError(`fleet-watch last wrote its state ${Math.round((now - polledAt) / MS_PER_MINUTE)} minutes ago: that is not a reading of the fleet`);
  const roster = rosterOf(captures, { wroteAt, capturesPath });
  const up = roster.filter(({ name, answered }) => answered && !notReady.includes(name)).map(({ name }) => name).toSorted(byNumberedName);
  const down = [...new Set([...roster.filter(({ name }) => !up.includes(name)).map(({ name }) => name), ...notReady])].toSorted(byNumberedName);
  return { up, down, polledAt };
}

function readCaptures(capturesPath: string): FleetCaptures {
  const captures = JSON.parse(readFileSync(capturesPath, "utf8"));
  const isMalformedCaptures = captures === null || typeof captures !== "object" || captures.workers === null || typeof captures.workers !== "object" || Array.isArray(captures.workers);
  if (isMalformedCaptures) {
    throw new TypeError(`${capturesPath}: an object with a \`workers\` object was expected`);
  }
  return captures;
}

function rosterOf(captures: FleetCaptures, { wroteAt, capturesPath }: RosterSource): RosterEntry[] {
  const roster = Object.entries(captures.workers).map(([key, entry]) => {
    const seenAt = (entry as CapturedWorker | null)?.seenAt as number;
    if (!Number.isFinite(seenAt)) throw new TypeError(`${capturesPath}: ${workerName(key)} has no numeric seenAt`);
    return { name: workerName(key), answered: wroteAt - seenAt <= POLL_SLACK_MS };
  });
  if (roster.length === 0) throw new RangeError(`${capturesPath} names no worker: nothing is known to be up or down`);
  return roster;
}

/**
 * Returns the worker's name: an address has no business in a message to a chat provider.
 * @param key `<name>  <host>:<port>` or a bare name
 */
export function workerName(key: string): string {
  return key.trim().split(/\s+/, 1)[0];
}

/**
 * `fleet-watch`'s state: worker -> since when it has not been ready, and the time the file was written (its modification time), which is what
 * lets the source refuse a watcher that stopped. A MISSING file throws: `fleet-watch`'s own reader calls that "empty", which is right for it and
 * would be a false all-clear here. **Only the worker's NAME is kept.** The key is `<name>  <host>:<port>`, and a LAN address has no business in a
 * message to a chat provider or in a ledger.
 * @param options where the state file is
 * @param options.path the state file `fleet-watch` writes
 */
export function readFleetState({ path }: PathOption): FleetStateReading {
  const stored = JSON.parse(readFileSync(path, "utf8"));
  if (stored === null || typeof stored !== "object" || Array.isArray(stored)) throw new TypeError(`${path}: an object of worker to time was expected`);
  const state: Record<string, number> = {};
  for (const [key, since] of Object.entries(stored)) {
    const name = key.trim().split(/\s+/, 1)[0];
    state[name] = Math.min(state[name] ?? Infinity, Number(since));
  }
  return { state, writtenAt: statSync(path).mtimeMs };
}
