/** A new-ticket request on the board (`WriterRun`): the record of its run, and its status, read from its phase, its wait and its failure. */
import type { WriterRun, WriterStatus } from "./writer-run.types.ts";

/** The most new-ticket requests that are not finished at once: a fourth is refused until one ends. */
export const MAX_WRITER_RUNS = 3;

/**
 * The status of a writer run, from its phase, its wait and its failure. PURE.
 * @param run the writer run to read
 */
export function writerStatus(run: WriterRun): WriterStatus {
  if (run.failure !== undefined) return "failed";
  if (run.phase === "queued") return "queued";
  if (run.phase === "finished") return "done";
  if (run.waiting !== undefined) return "waiting";
  return "writing";
}

/**
 * Whether a writer run holds a worker slot: it is starting or running.
 * @param run the writer run to check
 */
export const isWriterLive = (run: WriterRun): boolean => run.phase === "starting" || run.phase === "running";
