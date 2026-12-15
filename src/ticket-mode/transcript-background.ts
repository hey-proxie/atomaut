// @ts-check
// module: a run's background work as its transcript shows it -- the board's first source for whether a shell, a Monitor or an agent still runs (HEY-94)
//
// THE PANE CANNOT SAY. Its status line counts shells and Monitors, and `N background tasks` once an agent runs beside one, but a background agent ALONE leaves
// no count at all (read on Claude Code 2.1.347, 2026-12-15). The transcript is what the stop hook already trusts, so the board reads the same file with the same
// `liveBackgroundWork`, and the two agree on what is live. A transcript the board cannot find or read says nothing, and the pane is read as before.
import { readFile, stat } from "node:fs/promises";
import { liveBackgroundWork } from "./background-work.ts";
import { remember, transcriptOf } from "./allowance.ts";
import type { Entry } from "./queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "./pool-context.ts";

/** What a transcript shows of its run's background work: `live` when a shell, a Monitor or an agent runs, `over` when none does. */
export type TranscriptBackground = "live" | "over";

/** What was last read of one transcript: the size and time it had, and what it showed. */
type Read = Readonly<{ size: number; mtimeMs: number; answer: TranscriptBackground }>;

/** What each pool remembers of the transcripts it read, by path, kept with the pool and dropped with it. */
const memories = new WeakMap<PoolContext, Map<string, Read>>();

/**
 * What the run's transcript shows of its background work, or null when it says nothing: the run has no session, its transcript is not found, or it cannot be read.
 * The whole file is read, off the loop, because a shell's start can lie far back; it is read again only when its size or time changed, so an idle run's
 * transcript, which does not grow, is parsed once and not on every tick.
 */
export async function transcriptBackground(ctx: PoolContext, entry: Entry): Promise<TranscriptBackground | null> {
  try {
    const path = transcriptOf(ctx, entry);
    if (path === null) return null;
    const { size, mtimeMs } = await stat(path);
    const reads = readsOf(ctx);
    const last = reads.get(path);
    if (last !== undefined && last.size === size && last.mtimeMs === mtimeMs) return last.answer;
    const { shells, monitors, agents } = liveBackgroundWork(await readFile(path, "utf8"));
    const answer = shells.length + monitors.length + agents.length > 0 ? "live" : "over";
    remember(reads, path, { size, mtimeMs, answer });
    return answer;
  } catch {
    return null;
  }
}

function readsOf(ctx: PoolContext): Map<string, Read> {
  const held = memories.get(ctx) ?? new Map<string, Read>();
  memories.set(ctx, held);
  return held;
}
