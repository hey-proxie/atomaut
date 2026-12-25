// @ts-check
import { loadState } from "../dependency-updates/filed.ts";
import type { DependencyState, Entry } from "../dependency-updates/filed.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { currentFix, fixMergedOn } from "./fix-record.ts";

/** The board's fix for a held check: the ticket it filed, or a writer run asked for one that has not ended. */
export type FixOwner = Readonly<{ ticket: string } | { requested: true }>;

/**
 * One read of the board's fix tickets: the fix that owns a check in a repository (`owner/name`), or null when none is filed or being filed; the last fix of the check that merged, or null; and whether a ticket's pull
 * requests merged.
 */
export type FixReads = Readonly<{ ownerOf: (repository: string, check: string) => FixOwner | null; lastMerged: (repository: string, check: string) => string | null; merged: (ticket: string) => boolean }>;

/** No fix owns anything: what a board reads when its record cannot be read. */
const NONE: FixReads = { ownerOf: () => null, lastMerged: () => null, merged: () => false };

/**
 * The reads over the dependency sweep's record at `path` and the queue, made afresh at each call. A record that cannot be read owns nothing, so a held pull request names no fix, and `say` is told why,
 * once for each reason: the sweep that writes the file says so too, and asks for nothing until it is mended.
 * @param path the file of the dependency sweep's record
 * @param queue the queue as it is at the time of the call
 * @param say receives the line that says why the record cannot be read
 */
export function fixReadsOf(path: string, queue: () => Queue, say: (line: string) => void): () => FixReads {
  const said = new Set<string>();
  return () => {
    const state = stateOrNull(path, said, say);
    if (state === null) return NONE;
    return readsOf(state, queue);
  };
}

/**
 * The dependency sweep's record at `path`, or null when it cannot be read, which is said once for each reason.
 * @param path the file of the dependency sweep's record
 * @param said the reasons already said
 * @param say receives the line that says why the record cannot be read
 */
function stateOrNull(path: string, said: Set<string>, say: (line: string) => void): DependencyState | null {
  try {
    return loadState(path);
  } catch (err) {
    return reportUnreadable(String((err as Error)?.message ?? err).split("\n")[0]!, said, say);
  }
}

function reportUnreadable(why: string, said: Set<string>, say: (line: string) => void): null {
  if (!said.has(why)) say(`the board's fix tickets for checks red on main cannot be read (${why}), so a held pull request names none`);
  said.add(why);
  return null;
}

/**
 * The reads over one loaded record and the queue as it is now.
 * @param state the dependency sweep's record as it was loaded
 * @param queue the queue as it is at the time of the call
 */
function readsOf(state: DependencyState, queue: () => Queue): FixReads {
  const current = queue();
  const merged = (ticket: string): boolean => fixMergedOn(current, ticket);
  return {
    merged,
    lastMerged: (repository, check) => currentFix(state.tickets, repository, { check, merged }).lastMerged,
    ownerOf: (repository, check) => ownerOfEntry(currentFix(state.tickets, repository, { check, merged }).entry),
  };
}

function ownerOfEntry(entry: Entry | undefined): FixOwner | null {
  if (entry?.state === "filed") return { ticket: entry.ticket };
  return entry?.state === "requested" ? { requested: true } : null;
}
