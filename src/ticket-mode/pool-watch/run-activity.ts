// @ts-check
/**
 * When a run's Claude session last wrote anything (HEY-427): the newest modification time of its transcript and of its subagents' transcripts, which Claude Code files under `<session>/subagents/`. It is asked only
 * when `GET /api/run-changes` is, so a pass pays nothing for it.
 */
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { transcriptOf } from "../claude-account/allowance/transcript.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/**
 * The time of the newest transcript of the run `entry`, in ms, or null when there is none to read.
 * @param context the pool, which names each run's session
 * @param entry the run
 */
export function transcriptActivity(context: PoolContext, entry: Entry): number | null {
  const main = transcriptOf(context, entry);
  if (main === null) return null;
  const times = [main, ...subagentTranscripts(main.slice(0, -".jsonl".length))].flatMap(modifiedAt);
  return times.length === 0 ? null : Math.max(...times);
}

/** The transcripts under the `subagents` folder of the session folder `session`, at any depth; none when there is no folder. */
function subagentTranscripts(session: string): string[] {
  const folder = join(session, "subagents");
  try {
    return readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".jsonl")).map((name) => join(folder, name));
  } catch {
    return [];
  }
}

/** The modification time of `path` in a list of one, or an empty list when it cannot be read. */
function modifiedAt(path: string): number[] {
  try {
    return [statSync(path).mtimeMs];
  } catch {
    return [];
  }
}
