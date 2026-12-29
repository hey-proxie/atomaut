/**
 * The messages the ingest is owed a turn for, one at most per transcript.
 *
 * THE RULE, WHAT IS OWED (a11ign/agent-org#1570, metrics-outage repeat of 2026-10-16). STALE is not "no turn anywhere for ten minutes": a long tool call is a session that writes no
 * message for ten minutes and is healthy, and the store's newest turn is then ten minutes old with nothing owed. The ingest is OWED a turn for a message it has had two runs to turn:
 * the hold-back (`QUIET_MS`, `store/transcript/settled-boundary.ts`) keeps a message out of the run that reads it, so it is turned on the run after, one interval (five minutes, the unit's timer) later. A message
 * is owed once it was past the hold-back at the PREVIOUS run, i.e. `QUIET_MS + INGEST_EVERY_MS` (ten minutes) old now. The store is STALE when a transcript's newest owed message has
 * NO turn of its own in the store. Only a turn-producing message is one: a Claude `assistant` line with its `message.usage` (the store builds a turn from it), or a Codex
 * `token_usage_record`. A tool call's result is a `user` line that produces no turn, so a call that runs for ten minutes owes nothing until its own turn is due.
 * A TOUCHED FILE IS NOT A MESSAGE (a11ign/a11ign#928, three false incidents on 2026-10-10): a session that has finished its last message still rewrites its `last-prompt` and
 * `cost-state` lines, which carry no timestamp and no message, so its file moves while it produces no turn. The test reads the timestamp of the line, never the file's mtime,
 * and the mtime is only the cheap "could it hold one" filter in front of reading it.
 * A message is owed only inside a window (`OWED_WINDOW_MS`) of the ten-minute mark: an owed message older than that is not evidence that the ingest is failing now.
 */
import { statSync } from "node:fs";
import { basename } from "node:path";

import { rolloutId } from "../../../ticket-mode/outcomes/codex-turns.ts";
import type { TranscriptRecord } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import { QUIET_MS } from "../../store/transcript/settled-boundary.ts";
import { MS_PER_MINUTE, STALE_AFTER_MS } from "../freshness-reading.ts";
import type { Owed } from "../freshness-reading.types.ts";
import type { OwedTurnsInput } from "./owed-turns.types.ts";
import { transcriptPaths } from "./transcript-roots.ts";
import { newestLineAt } from "./transcript-tail.ts";

/** The ingest timer's interval (host-units/ runs this unit every five minutes): one run holds a message back, the next one turns it. */
export const INGEST_EVERY_MS = 5 * MS_PER_MINUTE;
/** A message is owed a turn once it was past the hold-back at the PREVIOUS run: the hold-back plus one interval before the check (ten minutes). */
export const OWED_AFTER_MS = QUIET_MS + INGEST_EVERY_MS;
/** Owed messages are looked for this far back from `OWED_AFTER_MS` and no further: a message older than the window is not evidence that the ingest is failing now. */
const OWED_WINDOW_MS = STALE_AFTER_MS;

/**
 * A line the ingest turns into a `turn`: a Claude `assistant` line with its `message.usage` (the store builds the turn from it), or a Codex `token_usage_record` with its `response_id`. A user line, a tool's result included, makes no turn.
 * @param record one parsed line of a transcript
 */
const isTurnProducing = (record: TranscriptRecord): boolean => (record?.type === "assistant" && !!record.message?.usage) || (record?.type === "token_usage_record" && !!record.payload?.usage && !!record.payload?.response_id);

/**
 * The messages the ingest is owed a turn for, one at most per transcript: the newest owed message of each transcript under `roots` (see `owedOf`).
 * @param options what the reading reads
 * @param options.roots the roots the transcripts live under
 * @param options.now the time of the reading, in milliseconds
 */
export function owedTurns({ roots, now }: OwedTurnsInput): Owed[] {
  const owed: Owed[] = [];
  for (const path of transcriptPaths(roots)) {
    const message = owedOf(path, now);
    if (message !== null) owed.push(message);
  }
  return owed;
}

/**
 * The message of one transcript the ingest is owed a turn for, or `null`: its newest turn-producing line at or before the ten-minute mark, when that line is inside the window.
 * The file's mtime is only the cheap filter (a message written before the window cannot be inside it); the line's own timestamp is the test. A Claude transcript's turns are keyed by the file's name
 * (store.ts `transcriptId`); a Codex rollout's by its uuid, and one with no uuid has no key and is not owed.
 * @param path the transcript to check
 * @param now the time the check is made at, in milliseconds
 */
function owedOf(path: string, now: number): Owed | null {
  const since = now - OWED_AFTER_MS - OWED_WINDOW_MS;
  const modified = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (modified < since) return null;
  const found = newestTurnLine(path, now - OWED_AFTER_MS);
  if (found === null || found.at < since) return null;
  const transcript = found.record.type === "assistant" ? basename(path, ".jsonl") : rolloutId(path);
  return transcript ? { transcript, at: found.at } : null;
}

/**
 * The newest turn line of a transcript at or before `by`; a transcript gone between the listing and the read holds none.
 * @param path the transcript to read
 * @param by the newest time a turn may have, in milliseconds
 */
function newestTurnLine(path: string, by: number): ReturnType<typeof newestLineAt> {
  try {
    return newestLineAt(path, by, isTurnProducing);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw error;
  }
}
