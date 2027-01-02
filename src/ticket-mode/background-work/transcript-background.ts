/**
 * A run's background work as its transcript shows it: the board's first source for whether a shell, a Monitor, an agent or a Workflow run still runs (HEY-94).
 *
 * The pane cannot say. Its status line counts shells and Monitors, and `N background tasks` once an agent runs beside one, but a background agent ALONE leaves no
 * count at all (read on Claude Code 2.1.347, 2026-12-15). The transcript is what the Stop hook already trusts, so the board reads the same file with the same
 * `liveBackgroundWork`, and the two agree on what is live, except that only the board knows when the run's Claude process started (HEY-182), so work of an earlier
 * process is `over` here and still counted by the Stop hook, which errs towards letting a stop through. A transcript the board cannot find or read says nothing, and the pane is read as before.
 */
import { readFile, stat } from "node:fs/promises";

import { remember } from "../claude-account/allowance/remember.ts";
import { transcriptOf } from "../claude-account/allowance/transcript.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { terminalsOf } from "../terminals/terminals-of.ts";
import { liveBackgroundWork, liveCount } from "./background-work.ts";
import type { ProcessStart, Read, ShownText, TranscriptBackground } from "./transcript-background.types.ts";

/** What each pool remembers of the transcripts it read, by path, kept with the pool and dropped with it. */
const memories = new WeakMap<PoolContext, Map<string, Read>>();

/**
 * What the transcript of the run `entry` shows of its background work, found through `context`, or null when it says nothing: the run has no session, its transcript is not
 * found, or it cannot be read. The whole file is read, off the loop, because a shell's start can lie far back; it is read again only when its size or time changed, so an
 * idle run's transcript, which does not grow, is parsed once and not on every tick.
 * @param context the pool the run belongs to
 * @param entry the run
 */
export async function transcriptBackground(context: PoolContext, entry: Entry): Promise<TranscriptBackground | null> {
  try {
    const path = transcriptOf(context, entry);
    return path === null ? null : await readBackground(readsOf(context), path, () => processStart(context, entry));
  } catch {
    return null;
  }
}

/**
 * What the transcript at `path` shows, from what `reads` remembers of it while its size and time are those it had. Work shown as live is judged again against the start of the Claude process
 * that now holds the session, which `processStart` reads: work of an earlier process is over. A transcript that shows none never asks, and a start that cannot be read leaves `live`.
 * @param reads what the pool remembers of the transcripts it read
 * @param path the transcript's path
 * @param processStart when the Claude process that holds the session started, or null when it cannot be read
 */
async function readBackground(reads: Map<string, Read>, path: string, processStart: ProcessStart): Promise<TranscriptBackground> {
  const { size, mtimeMs } = await stat(path);
  const last = reads.get(path);
  const same = last?.size === size && last.mtimeMs === mtimeMs ? last : null;
  const { text, shown } = same === null ? await freshlyShown(path) : { text: null, shown: same.shown };
  const startedAt = shown === "over" ? null : await processStart();
  if (same !== null && same.startedAt === startedAt) return same.answer;
  const answer = startedAt === null ? shown : backgroundIn(text ?? await readFile(path, "utf8"), startedAt);
  return remembered(reads, path, { size, mtimeMs, shown, startedAt, answer });
}

/** The text of the transcript at `path` as it is now, and what it shows. */
async function freshlyShown(path: string): Promise<ShownText> {
  const text = await readFile(path, "utf8");
  return { text, shown: backgroundIn(text) };
}

/** Remembers `read` of the transcript at `path` in `reads`, and gives its answer. */
function remembered(reads: Map<string, Read>, path: string, read: Read): TranscriptBackground {
  remember(reads, path, read);
  return read.answer;
}

/** Whether the `transcript` text shows any shell, Monitor, agent or Workflow run still running, started by the process that began at `startedAt` or later when it is given. */
function backgroundIn(transcript: string, startedAt?: number): TranscriptBackground {
  return liveCount(liveBackgroundWork(transcript, startedAt)) > 0 ? "live" : "over";
}

/**
 * When the Claude process of the run `entry`'s pane started, read through `context`, or null when the run has no pane or the pool cannot read it. A run whose record holds no pane is read at its workspace's root pane.
 * @param context the pool the run belongs to
 * @param entry the run
 */
async function processStart(context: PoolContext, entry: Entry): Promise<number | null> {
  const pane = entry.pane ?? (entry.workspace === undefined ? undefined : terminalsOf(context).paneOf(entry.workspace));
  return pane === undefined ? null : (await context.paneClaudeStart?.(pane)) ?? null;
}

/**
 * The reads this pool remembers, kept with the pool `context` and dropped with it.
 * @param context the pool
 */
function readsOf(context: PoolContext): Map<string, Read> {
  const held = memories.get(context) ?? new Map<string, Read>();
  memories.set(context, held);
  return held;
}
