/**
 * A run's background work as its transcript shows it: the board's first source for whether a shell, a Monitor or an agent still runs (HEY-94).
 *
 * The pane cannot say. Its status line counts shells and Monitors, and `N background tasks` once an agent runs beside one, but a background agent ALONE leaves no
 * count at all (read on Claude Code 2.1.347, 2026-12-15). The transcript is what the Stop hook already trusts, so the board reads the same file with the same
 * `liveBackgroundWork`, and the two agree on what is live. A transcript the board cannot find or read says nothing, and the pane is read as before.
 */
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
 * What the transcript of the run `entry` shows of its background work, found through `ctx`, or null when it says nothing: the run has no session, its transcript is not
 * found, or it cannot be read. The whole file is read, off the loop, because a shell's start can lie far back; it is read again only when its size or time changed, so an
 * idle run's transcript, which does not grow, is parsed once and not on every tick.
 */
export async function transcriptBackground(ctx: PoolContext, entry: Entry): Promise<TranscriptBackground | null> {
  try {
    const path = transcriptOf(ctx, entry);
    return path === null ? null : await readBackground(readsOf(ctx), path);
  } catch {
    return null;
  }
}

/** What the transcript at `path` shows, from what `reads` remembers of it while its size and time are those it had. */
async function readBackground(reads: Map<string, Read>, path: string): Promise<TranscriptBackground> {
  const { size, mtimeMs } = await stat(path);
  const last = reads.get(path);
  if (last !== undefined && last.size === size && last.mtimeMs === mtimeMs) return last.answer;
  const answer = backgroundIn(await readFile(path, "utf8"));
  remember(reads, path, { size, mtimeMs, answer });
  return answer;
}

/** Whether the `transcript` text shows any shell, Monitor or agent still running. */
function backgroundIn(transcript: string): TranscriptBackground {
  const { shells, monitors, agents } = liveBackgroundWork(transcript);
  return shells.length + monitors.length + agents.length > 0 ? "live" : "over";
}

/** The reads this pool remembers, kept with the pool `ctx` and dropped with it. */
function readsOf(ctx: PoolContext): Map<string, Read> {
  const held = memories.get(ctx) ?? new Map<string, Read>();
  memories.set(ctx, held);
  return held;
}
