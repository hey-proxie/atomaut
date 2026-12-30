/**
 * Reading back what a synchronous call printed on stderr.
 */

import type { CapturedRun, CapturedStderr, WriteCallback } from "../converse.types.ts";

/**
 * What the queue printed while `run` ran. `queueOrLose` reports by writing to stderr and returning an exit code, and its refusal text
 * is the thing the chairman is owed, so it is read there rather than rebuilt here. Synchronous on purpose: nothing else writes during it.
 * @param run the call whose stderr is read
 */
export function capturingStderr<T>(run: CapturedRun<T>): CapturedStderr<T> {
  const original = process.stderr.write;
  const chunks: string[] = [];
  try {
    process.stderr.write = captureWrites(chunks);
    return { value: run(), stderr: chunks.join("") };
  } finally {
    process.stderr.write = original;
  }
}

/**
 * The stderr writer that keeps each chunk in `chunks` instead of printing it, and calls the callback a write was given, as stderr does.
 * @param chunks the list the written chunks are kept in
 */
function captureWrites(chunks: string[]): typeof process.stderr.write {
  return ((chunk: unknown, ...rest: unknown[]) => {
    chunks.push(String(chunk));
    (rest.find((part) => typeof part === "function") as WriteCallback | undefined)?.();
    return true;
  }) as typeof process.stderr.write;
}
