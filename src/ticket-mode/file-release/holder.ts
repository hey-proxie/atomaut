/** Who holds a file a run gave up (HEY-595), read from the queue in memory: what a `file` wait waits on. */
import { doesPathsOverlap } from "../board-view/file-holds/overlap-hold/path-overlap.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** Who holds `path` of the run whose tickets are `members`, in words, or null once the run has it. A run that woke and is not settled yet has it back on the next pass. PURE. */
export function holderOfFile(members: readonly Entry[], path: string): string | null {
  const records = members.map(({ fileRelease }) => fileRelease);
  const out = records.flatMap((record) => record?.out ?? []).find((each) => isCovering(each.path, path));
  if (out !== undefined) return out.pull === undefined ? out.key : `${out.key} #${out.pull}`;
  return records.flatMap((record) => record?.released ?? []).some((each) => isCovering(each, path)) ? "the board until its next pass" : null;
}

/** Whether `held`, a path or a whole repository as `<repo>:`, covers or is inside `path`. PURE. */
const isCovering = (held: string, path: string): boolean => doesPathsOverlap(held, path) || (held.endsWith(":") && path.startsWith(held));
