/** Node's own modules only, so the reader (a leaf) can import it. */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { CompletionRecord } from "./tick-completion.types.ts";

export const COMPLETION_FILE = "work-tick-completion.json";

/**
 * Beside the wake ledger, which the tick already resolves (`--ledger`, else the host's state directory) and which `messaging:watch` can resolve the same way.
 * @param ledgerPath the path of the wake ledger
 */
export function completionPath(ledgerPath: string): string {
  return join(dirname(ledgerPath), COMPLETION_FILE);
}

/**
 * Atomic, so a reader never sees half a record. The unit's own timestamp moves even when a tick dies at import, so only the tick, which knows it reached the end of main(), can say it completed. A tick that died writes nothing.
 * @param path the completion file to write
 * @param record the completion record
 * @param record.at `at` is epoch milliseconds
 * @param record.exit `exit` the code the tick is about to exit with
 */
export function writeCompletion(path: string, { at, exit }: CompletionRecord) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ at, exit })}\n`);
  renameSync(temporary, path);
}

/**
 * A record that is absent or unreadable THROWS a `TypeError`: no record is "no tick is known to have completed", and handing a clean reading back would be
 * the all-clear this record exists to refuse.
 * @param path the completion file to read
 */
export function readCompletion(path: string): CompletionRecord {
  const text = completionText(path);
  const parsed = parsedCompletion(text, path);
  if (!Number.isFinite(parsed?.at) || !Number.isSafeInteger(parsed?.exit)) {
    throw new TypeError(`the work-tick completion record at ${path} has no numeric \`at\` and integer \`exit\`: ${text.slice(0, 80).trim()}`);
  }
  return { at: parsed.at, exit: parsed.exit };
}

function completionText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new TypeError(`no work-tick completion record at ${path}: no tick is known to have completed (${(error as Error).message})`, { cause: error });
  }
}

function parsedCompletion(text: string, path: string) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new TypeError(`the work-tick completion record at ${path} is not JSON`, { cause: error });
  }
}
