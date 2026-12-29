/** The count of refusals in a row, kept in one file for each worker. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import type { Count, HookResult } from "../agents/worker-stop-hook.types.ts";
import { thrownFields } from "../lib/thrown.ts";
import type { CountFile } from "./refusal-count.types.ts";

/**
 * The allowance a satisfied turn returns, clearing the refusal count for `row` unless the count could not be read or written, in which case that is said and
 * nothing more ("in a row" ends at a satisfied turn; a clear that cannot be written leaves a count that errs toward allowing). `session` is the stopped
 * session, `countPath` the count file and `row` the row's count word.
 */
export function satisfiedResult(session: string, countPath: string, row: string): HookResult {
  const before = readRefusals(countPath, row);
  if (before !== null && before > 0) {
    const failed = writeRefusals(countPath, { row, refusals: 0 });
    if (failed !== null) return { code: 0, say: [`worker:stop-hook: the refusal count of ${session} could not be cleared (${failed}).`] };
  }
  return { code: 0, say: [] };
}

/**
 * The refusals so far for `row`: 0 for no file or another row's (a new claim starts again), `null` for a file that is there and cannot be read.
 * @param path the count file
 * @param row the row's count word
 */
export function readRefusals(path: string, row: string): number | null {
  const file = readCountFile(path);
  if ("refusals" in file) return file.refusals;
  return refusalsOfRow(file.text, row);
}

function readCountFile(path: string): CountFile {
  try {
    return { text: readFileSync(path, "utf8") };
  } catch (error) {
    return { refusals: thrownFields(error).code === "ENOENT" ? 0 : null };
  }
}

function refusalsOfRow(raw: string, row: string): number | null {
  try {
    return countOfRow(JSON.parse(raw) as Partial<Count>, row);
  } catch {
    return null;
  }
}

function countOfRow(parsed: Partial<Count>, row: string): number | null {
  const isMalformedRecord = !Number.isSafeInteger(parsed.refusals) || typeof parsed.row !== "string";
  if (isMalformedRecord || typeof parsed.refusals !== "number" || parsed.refusals < 0) return null;
  return parsed.row === row ? parsed.refusals : 0;
}

/**
 * The count is written to a temporary file and renamed over the old one, so a hook reading while another writes sees the previous count and never half of this one.
 * @param path the count file
 * @param count the count to write
 * @returns the reason the count could not be written, or null. A refusal that cannot be counted is never issued.
 */
export function writeRefusals(path: string, count: Count): string | null {
  try {
    writeCountFile(path, count);
    return null;
  } catch (error) {
    return String(thrownFields(error).message ?? error).split("\n", 1)[0];
  }
}

function writeCountFile(path: string, count: Count): void {
  mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(count)}\n`);
  renameSync(`${path}.tmp`, path);
}
