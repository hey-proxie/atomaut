/** The watch lines of the ledger, and the watches they add up to. */
import { isKeyed, STATUS } from "../../ledger/ledger.ts";
import type { KeyedLine, LedgerLine } from "../../ledger/ledger.types.ts";
import { stateFingerprint } from "../event.ts";
import { splitThing,WATCHABLE } from "./kinds.ts";
import type { ThingLine, Watch, WatchFold } from "./ledger-fold.types.ts";

/** The ledger `direction` of `add` and `remove`, and the event `kind` the watcher tells (`event.ts`). */
export const WATCH_DIRECTION = "watch";

export const WATCH_KIND = "watch";
const KEY_PREFIX = "watch:";

/**
 * Returns the event key the core dedupes this watch under.
 * @param thing the thing, as `kind:id`
 */
export function watchKey(thing: string): string {
  return `${KEY_PREFIX}${thing}`;
}

const isTold = (line: LedgerLine): boolean => line.direction !== "in" && (line.status === STATUS.sent || line.status === STATUS.digested);

/**
 * Returns the watches still running: added, not removed, and not yet told their final state.
 * @param lines the ledger's lines
 */
export function activeWatches(lines: LedgerLine[]): Watch[] {
  return foldWatches(lines).values().filter((watch) => watch.active && !watch.ended).toArray();
}

/**
 * Every thing ever watched, as the ledger now says it is. Lines are applied in order, so a thing added again after it was removed starts afresh. Every watch is a fold of the
 * ledger's watch lines and the core's telling lines, so nothing else has to be kept in step with it.
 * @param lines the ledger's lines
 */
export function foldWatches(lines: LedgerLine[]): Map<string, Watch> {
  const watches: Map<string, Watch> = new Map();
  for (const line of lines) {
    if (line.direction === WATCH_DIRECTION && isThingLine(line)) noteWatchLine({ line, watches });
    else if (isKeyed(line) && line.key.startsWith(KEY_PREFIX) && isTold(line)) noteToldLine({ line, watches });
  }
  return watches;
}

const isThingLine = (line: LedgerLine): line is ThingLine => typeof line.thing === "string";

function noteWatchLine({ line, watches }: WatchFold<ThingLine>): void {
  const existing = watches.get(line.thing);
  if (line.op === "add") watches.set(line.thing, { ...splitThing(line.thing), thing: line.thing, messageRef: String(line.messageRef), addedAt: String(line.ts), baselineHash: String(line.stateHash), toldHash: null, active: true, ended: false });
  else if (existing !== undefined && line.op === "remove") existing.active = false;
}

/**
 * A watch ends when its final state has been told, not when it was observed. The end is derived: the ledger holds a `sent` or `digested` delivery for the thing whose
 * `stateHash` is a terminal state's. A final telling that FAILED or was deferred leaves the watch listed, and the next tick offers it again; a line written at observation
 * time could not do that. The same fold gives the second tick nothing to tell, which is why removal-on-terminal needs no separate "ended" line.
 * @param entry the core's telling line and the watches folded so far
 * @param entry.line the core's delivery line for a watch
 * @param entry.watches the watches folded so far, by thing
 */
function noteToldLine({ line, watches }: WatchFold<KeyedLine>): void {
  const watch = watches.get(line.key.slice(KEY_PREFIX.length));
  if (watch !== undefined && watch.active && !watch.ended) Object.assign(watch, { toldHash: String(line.stateHash), ended: isTerminalHash(watch.kind, String(line.stateHash)) });
}

/**
 * Returns whether `hash` is the fingerprint of a final state (a delivery line holds the hash, not the state).
 * @param kind the kind of thing
 * @param hash the fingerprint a delivery line holds
 */
function isTerminalHash(kind: string, hash: string): boolean {
  return WATCHABLE[kind].terminal.some((state) => stateFingerprint({ state }) === hash);
}
