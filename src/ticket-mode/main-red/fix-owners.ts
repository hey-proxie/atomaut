// @ts-check
import { loadState } from "../dependency-updates/filed.ts";
import type { DependencyState, Entry } from "../dependency-updates/filed.types.ts";
import { currentFix, isFixMergedOn } from "./fix-record.ts";
import type { FixOwner, FixReads, FixReadsReader } from "./fix-owners.types.ts";
import type { LineSink, QueueReader } from "./index.types.ts";

/** No fix owns anything: what a board reads when its record cannot be read. */
const NONE: FixReads = { ownerOf: () => null, lastMerged: () => null, merged: () => false };

/**
 * The reads over the dependency sweep's record at `path` and the queue, made afresh at each call. A record that cannot be read owns nothing, so a held pull request names no fix, and `say` is told why,
 * once for each reason: the sweep that writes the file says so too, and asks for nothing until it is mended.
 * @param path the file of the dependency sweep's record
 * @param queue the queue as it is at the time of the call
 * @param say receives the line that says why the record cannot be read
 */
export function fixReadsOf(path: string, queue: QueueReader, say: LineSink): FixReadsReader {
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
function stateOrNull(path: string, said: Set<string>, say: LineSink): DependencyState | null {
  try {
    return loadState(path);
  } catch (error) {
    return reportUnreadable(String((error as Error)?.message ?? error).split("\n", 1)[0]!, said, say);
  }
}

function reportUnreadable(why: string, said: Set<string>, say: LineSink): null {
  if (!said.has(why)) say(`the board's fix tickets for checks red on main cannot be read (${why}), so a held pull request names none`);
  said.add(why);
  return null;
}

/**
 * The reads over one loaded record and the queue as it is now.
 * @param state the dependency sweep's record as it was loaded
 * @param queue the queue as it is at the time of the call
 */
function readsOf(state: DependencyState, queue: QueueReader): FixReads {
  const current = queue();
  const isMerged = (ticket: string): boolean => isFixMergedOn(current, ticket);
  return {
    merged: isMerged,
    lastMerged: (repository, check) => currentFix(state.tickets, repository, { check, merged: isMerged }).lastMerged,
    ownerOf: (repository, check) => ownerOfEntry(currentFix(state.tickets, repository, { check, merged: isMerged }).entry),
  };
}

function ownerOfEntry(entry: Entry | undefined): FixOwner | null {
  if (entry?.state === "filed") return { ticket: entry.ticket };
  return entry?.state === "requested" ? { requested: true } : null;
}
