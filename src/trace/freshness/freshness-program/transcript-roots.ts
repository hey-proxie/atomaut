/**
 * Where the transcripts live, and each `.jsonl` found there.
 */
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { TranscriptRoot } from "./transcript-roots.types.ts";

/**
 * Where a transcript lives, as `trace.ts` reads them: Claude Code at `projects/<project>/<id>.jsonl`, Codex at `sessions/<year>/<month>/<day>/rollout-*.jsonl`; Codex may be absent.
 * @param home the user's home directory
 */
export function transcriptRoots(home: string = homedir()): TranscriptRoot[] {
  return [{ dir: join(home, ".claude", "projects"), depth: 1 }, { dir: join(home, ".codex", "sessions"), depth: 3, optional: true }];
}

/**
 * Every `.jsonl` a root holds at its depth, as `areSessionsWorking` walks them; an optional root that is absent holds none.
 * @param roots the roots to walk
 */
export function* transcriptPaths(roots: TranscriptRoot[]): Generator<string> {
  for (const { dir: directory, depth, optional } of roots) {
    if (optional && !existsSync(directory)) continue;
    yield* jsonlPathsUnder(directory, depth);
  }
}

function* jsonlPathsUnder(directory: string, depth: number): Generator<string> {
  const entries = readdirSync(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (depth > 0 && entry.isDirectory()) yield* jsonlPathsUnder(path, depth - 1);
    else if (depth <= 0 && entry.name.endsWith(".jsonl")) yield path;
  }
}
