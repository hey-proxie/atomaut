/** It reads nothing else and changes nothing. */
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { waitStateProblems } from "../src/ticket-mode/board-view/wait-state.ts";
import { readQueueAt } from "../src/ticket-mode/queue-store/read.ts";
import type { ViewEntry } from "../src/ticket-mode/board-view/view-types-and-filters.ts";
import type { TextReader, WaitStateInput } from "./check-wait-state.types.ts";
import { isInDatabase } from "../src/ticket-mode/queue-store/outside-file.ts";

const STDIN = 0;

/**
 * Says what is wrong with the waits, and returns 0 when nothing is, else 1.
 * @param argv the words after the script: a queue file, or none to read standard input
 * @param readText reads the file or standard input
 */
export function main(argv: readonly string[], readText: TextReader = (from) => readFileSync(from, "utf8")): number {
  const file = argv[0];
  const entries = entriesOf(file, JSON.parse(readText(file ?? STDIN)) as WaitStateInput);
  const problems = waitStateProblems(entries);
  console.log(problems.length === 0 ? `the waits are clean: ${entries.length} runs, none parked on a ticket wait, no wait cycle` : problems.join("\n"));
  return problems.length === 0 ? 0 : 1;
}

/**
 * The entries of what was `read`: the database's when `file` names one, else the list or the answer's own.
 * @param file the file that was named, if one was
 * @param read what was read from it
 */
function entriesOf(file: string | undefined, read: WaitStateInput): readonly ViewEntry[] {
  if (file !== undefined && isInDatabase(read)) return readQueueAt(file, 1).entries;
  return Array.isArray(read) ? read : (read.entries ?? []);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) process.exit(main(process.argv.slice(2)));
