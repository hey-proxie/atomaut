/** The transcript of a run's session. */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** One assistant record of a Claude transcript: message `id`, written at `at` ms, with `usage`. Claude Code writes one per content block, each repeating the usage. */
export const turnLine = (id: string, at: number, usage: Record<string, number>): string =>
  JSON.stringify({ type: "assistant", timestamp: new Date(at).toISOString(), message: { id, model: "claude-sonnet-5-5", usage } });

/**
 * The transcript of session `id`, under a project that is not the worktree's, with `lines`.
 * @param root the folder the transcripts are written under
 * @param id the session id, which names the transcript file
 * @param lines the records the transcript holds, one per line
 */
export function writeTranscript(root: string, id: string, lines: readonly string[]): string {
  const file = join(root, "transcripts", "-Users-me-work", `${id}.jsonl`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${lines.join("\n")}\n`);
  return file;
}
