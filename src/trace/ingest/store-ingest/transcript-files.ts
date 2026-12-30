/**
 * Which transcripts an ingest looks at: the Claude Code and Codex session files modified since the window began.
 */

import type { Dirent } from "node:fs";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import type { FoundTranscript, TranscriptRoots, TranscriptWalk } from "./transcript-files.types.ts";

const CODEX_DEPTH = 3;

/**
 * The transcripts of each kind that the ingest looks at, in the order they are read: the Claude Code sessions, then the Codex ones when there is a Codex root.
 * @param roots the roots of the transcripts, and the earliest modification time read
 * @param roots.root the transcripts' root directory
 * @param roots.codexRoot the Codex sessions' root directory, or null
 * @param roots.since the earliest modification time read
 */
export function transcriptSourcesOf({ root, codexRoot, since }: TranscriptRoots) {
  const sources = [{ kind: "claude" as const, files: transcriptsSince(root, since, 1) },
    ...(codexRoot && existsSync(codexRoot) ? [{ kind: "codex" as const, files: transcriptsSince(codexRoot, since, CODEX_DEPTH) }] : [])];
  return sources.flatMap((source) => source.files.map((found) => ({ kind: source.kind, ...found })));
}

/**
 * The `.jsonl` files exactly `depth` directories under `root`, modified since `since`. Claude Code keeps a session at `projects/<project>/<id>.jsonl` (depth 1, and its
 * `<id>/subagents/` files, deeper, are not read); Codex at `sessions/<year>/<month>/<day>/rollout-*.jsonl` (depth 3).
 */
function transcriptsSince(root: string, since: number, depth: number): FoundTranscript[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => transcriptsAt(entry, { path: join(root, entry.name), since, depth }));
}

function transcriptsAt(entry: Dirent, { path, since, depth }: TranscriptWalk): FoundTranscript[] {
  if (depth > 0 && entry.isDirectory()) return transcriptsSince(path, since, depth - 1);
  if (depth !== 0 || !entry.name.endsWith(".jsonl")) return [];
  const stat = statOrNull(path);
  return stat && stat.mtimeMs >= since ? [{ file: path, stat }] : [];
}

/**
 * A file that vanished between the listing and the stat is not a transcript to read; any other failure is real and throws.
 * @param path the file to stat
 */
function statOrNull(path: string) {
  try {
    return statSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
