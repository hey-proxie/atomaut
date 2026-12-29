/**
 * Whether any session is working: a message written inside the window and past the hold-back.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { QUIET_MS } from "../../store/transcript/settled-boundary.ts";
import { STALE_AFTER_MS } from "../freshness-reading.ts";
import type { SessionsWorkingInput } from "./sessions-working.types.ts";
import { newestLineAt } from "./transcript-tail.ts";

/** `type` of a record that is a message: Claude Code's two, and Codex's `response_item` (a Codex rollout has no bookkeeping line that rewrites itself after the last item). */
const MESSAGE_TYPES = new Set(["assistant", "user", "response_item"]);

/**
 * Whether any session is working: a `.jsonl` exactly `depth` directories under a root that holds a message line inside the window AND past the hold-back, `QUIET_MS` old or
 * more, which is the one the ingest is owed a turn for. A message younger than that is held back by design and is not evidence of anything. A file not modified inside the window
 * cannot hold such a line, so it is not opened; one that was modified is opened, because a modification alone is not a message. A root that is not optional and cannot be read THROWS:
 * "could not tell whether anyone is working" is never reported as "nobody is".
 * @param options what the check reads
 * @param options.roots the roots the transcripts live under
 * @param options.now the time the window is counted back from, in milliseconds
 * @param options.windowMs how far back a message may be, in milliseconds
 */
export function areSessionsWorking({ roots, now, windowMs = STALE_AFTER_MS }: SessionsWorkingInput): boolean {
  const since = now - windowMs;
  const hasSettledMessage = (directory: string, depth: number): boolean => readdirSync(directory, { withFileTypes: true }).some((entry) => {
    const path = join(directory, entry.name);
    if (depth > 0) return entry.isDirectory() && hasSettledMessage(path, depth - 1);
    return entry.name.endsWith(".jsonl") && hasWrittenSettledMessage(path, since, now);
  });
  return roots.some(({ dir: directory, depth, optional }) => !(optional && !existsSync(directory)) && hasSettledMessage(directory, depth));
}

function hasWrittenSettledMessage(path: string, since: number, now: number): boolean {
  const modified = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (modified < since) return false;
  return hasMessageSince(path, since, now - QUIET_MS);
}

/**
 * Whether a transcript holds a message from `since` on, at or before `by`. A transcript gone between the listing and the read holds none; any other refusal is thrown, so a transcript that cannot be read is
 * "could not tell", never "nobody is".
 * @param path the transcript to read
 * @param since the earliest time a message may have, in milliseconds
 * @param by the newest time a message may have, in milliseconds
 */
function hasMessageSince(path: string, since: number, by: number): boolean {
  try {
    return (newestMessageAt(path, by) ?? 0) >= since;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return false;
    throw error;
  }
}

/**
 * The time of the newest message line of a transcript at or before `by`, read from its end, or `null` when the tail holds none. A message line is a Claude Code `assistant` or `user`
 * record with a timestamp of its own, or a Codex `response_item`; `last-prompt`, `cost-state`, `attachment` and the rest are bookkeeping a session rewrites after its last message. A
 * transcript is written in order, so the newest message in the tail is the last one, and a line that does not parse is the one a writer is in the middle of. A message after `by` is
 * skipped and the read goes on back, so a tail that holds only messages inside the hold-back grows to the owed message behind them.
 * @param path the transcript to read
 * @param by the newest time a message may have, in milliseconds
 */
export function newestMessageAt(path: string, by: number = Infinity): number | null {
  return newestLineAt(path, by, (record) => MESSAGE_TYPES.has(record.type ?? ""))?.at ?? null;
}
