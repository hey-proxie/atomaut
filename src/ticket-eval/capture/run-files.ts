/**
 * What the board saved of a ticket's runs: the latest brief, the outcome log's records and the pull requests it opened. Only read.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { latestOutcomes, outcomesPath, readOutcomes } from "../../ticket-mode/outcomes/outcome-record.ts";
import { BRIEF_FILE } from "../../ticket-mode/worker-files/run-file-names.ts";
import type { OpenedPullLine, RunFiles } from "./case.types.ts";

const OPENED_PULLS = "opened-pulls.jsonl";

const textOf = (path: string): string | null => (existsSync(path) ? readFileSync(path, "utf8") : null);

/**
 * The saved files of the ticket's runs. THROWS on an outcome log that cannot be read: a log that is unread is not a ticket with no run.
 * @param stateDirectory the board's state directory
 * @param key the ticket's key
 */
export function runFiles(stateDirectory: string, key: string): RunFiles {
  const ticketDirectory = join(stateDirectory, "tickets", key);
  const runs = latestOutcomes(readOutcomes(outcomesPath(stateDirectory))).filter(({ ticket }) => ticket === key);
  const pullUrls = [...new Set([...runs.flatMap(({ prs = [] }) => prs), ...openedPulls(ticketDirectory)])];
  return { brief: textOf(join(ticketDirectory, BRIEF_FILE)), ticketDirectory, runs, pullUrls };
}

function openedPulls(ticketDirectory: string): string[] {
  const lines = (textOf(join(ticketDirectory, OPENED_PULLS)) ?? "").split("\n").filter(Boolean);
  return lines.map((line) => (JSON.parse(line) as OpenedPullLine).url);
}
