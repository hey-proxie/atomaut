// @ts-check
/**
 * It calls no API: it reads the transcripts `claude` and `codex` already write.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import type { Roots, Turn, TurnsOfText } from "./token-audit.types.ts";
import { breakdownLines, cacheRateLine } from "./token-audit/spend-tables.ts";
import { claudeTurns, codexTurns } from "./token-audit/transcript-turns.ts";

/** `0` a report was produced; `2` nothing could be read, which is NOT an org that spent nothing. */
export const EXIT = { REPORTED: 0, CANNOT_ASK: 2 };

/**
 * Prints the spend by day, model and session. Cache reads bill at a fraction of fresh input, so a figure that sums `input_tokens` and ignores `cache_read_input_tokens` is wrong by more than an order of magnitude, in the flattering direction.
 * A cache read rate that is not overwhelming would mean the two-minute cadence is buying nothing, since the tick keeps prefixes warm.
 * Codex rollouts carry no org session name, since they are the reviewers and their prompt comes through herdr rather than `addressed()`, so they are named `codex-reviewers`.
 */
export function main(): number {
  refuseUnknownFlags(["--claude-root", "--codex-root", "--since"], { entry: new URL("../commands/accounts/token-audit-cli.ts", import.meta.url).href, command: "node packages/agent-org/src/commands/accounts/token-audit-cli.ts" });
  const roots = rootsOf(process.argv);
  const since = flagValue(process.argv, "since");
  const turns = turnsOfRoots(roots);
  if (turns.length === 0) stopCannotRead(roots);
  const kept = since ? turns.filter((t) => t.day >= since) : turns;
  if (kept.length === 0) stopNoneSince(turns.length, since);
  process.stdout.write(`${reportOf(kept, roots, since)}\n`);
  return EXIT.REPORTED;
}

function rootsOf(argv: string[]): Roots {
  const home = process.env.HOME ?? "";
  return {
    claudeRoot: flagValue(argv, "claude-root") ?? join(home, ".claude", "projects"),
    codexRoot: flagValue(argv, "codex-root") ?? join(home, ".codex", "sessions"),
  };
}

function turnsOfRoots(roots: Roots): Turn[] {
  return [
    ...turnsUnder(roots.claudeRoot, (text) => claudeTurns(text)),
    ...turnsUnder(roots.codexRoot, (text) => codexTurns(text, "codex-reviewers")),
  ];
}

function turnsUnder(root: string, turnsOfText: TurnsOfText): Turn[] {
  return transcriptFiles(root).flatMap((file) => turnsIn(file, turnsOfText));
}

/**
 * The turns of the transcript `file`, or none when it cannot be read.
 * @param file the transcript
 * @param turnsOfText reads the turns of a transcript's text
 */
function turnsIn(file: string, turnsOfText: TurnsOfText): Turn[] {
  try {
    return turnsOfText(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}

function stopCannotRead(roots: Roots): never {
  throw new CommandStopError(`CANNOT ASK: no usage found under ${roots.claudeRoot} or ${roots.codexRoot}. `
    + "That is a failed read, NOT an org that spent nothing.", EXIT.CANNOT_ASK);
}

function stopNoneSince(count: number, since: string | undefined): never {
  throw new CommandStopError(`CANNOT ASK: ${count} turn(s) found but none on or after ${since}.`, EXIT.CANNOT_ASK);
}

function reportOf(kept: Turn[], roots: Roots, since: string | undefined): string {
  const header = `# Token audit${since ? ` (from ${since})` : ""}`;
  const count = `${kept.length} turns across ${transcriptFiles(roots.claudeRoot).length} claude transcript(s) and `
    + `${transcriptFiles(roots.codexRoot).length} codex rollout(s).`;
  return [header, "", count, "", ...breakdownLines(kept), cacheRateLine(kept)].join("\n");
}

/**
 * Every `*.jsonl` under `root`, recursively. A missing root is [], not a crash.
 */
export function transcriptFiles(root: string) {
  const found: string[] = [];
  for (const entry of entriesOf(root)) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) found.push(...transcriptFiles(path));
    else if (entry.name.endsWith(".jsonl")) found.push(path);
  }
  return found;
}

function entriesOf(root: string) {
  try {
    return readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
}
