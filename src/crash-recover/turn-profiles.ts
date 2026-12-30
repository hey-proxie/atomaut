/** The model and effort each transcript's last turn ran on, read from the trace a crash may have torn. */
import type { LaunchProfile } from "./pane-plan.types.ts";

/**
 * The last model/effort per transcript id, from the trace's `turn` events. A line that is not JSON is a torn write from the crash and is skipped.
 * @param ndjson the trace file's text, one JSON event per line
 */
export function lastTurnProfiles(ndjson: string): Map<string, LaunchProfile> {
  const last = new Map<string, LaunchProfile>();
  for (const line of ndjson.split("\n")) {
    if (!line.includes('"kind":"turn"')) continue;
    noteTurnProfile(line, last);
  }
  return last;
}

function noteTurnProfile(line: string, last: Map<string, LaunchProfile>): void {
  const turn = parseTurnLine(line);
  if (turn !== null && turn.transcript) last.set(turn.transcript, { model: turn.model, effort: turn.effort });
}

function parseTurnLine(line: string) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}
