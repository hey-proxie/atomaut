// @ts-check
/** Writes the flakes of a rerun that came out green. */
import { levelLine } from "../../../lib/text/level-line.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import type { Flake } from "../../pull-reading/flakes.types.ts";
import type { FlakeWrite } from "./flake-write.types.ts";

/**
 * Writes the flakes of a rerun that came out green (A11-300). False when the flake log cannot be written: the record is not marked passed, and the next watch writes it again (an unreadable log is mended by hand, never written over).
 * @param given the pool, the run, the pull request and the record-pass step whose flakes are written
 * @param given.ctx the pool's context, which holds the flake log and the clock
 * @param given.entry the run of the pull request
 * @param given.url the pull request's address
 * @param given.step the record-pass step whose flakes are written
 */
export function wroteFlakes(given: FlakeWrite): boolean {
  const isRecorded = recordFlakes(given);
  if (isRecorded) log(levelLine(`${given.entry.ticket.key}: ${given.step.record.note}`, "info"));
  return isRecorded;
}

function recordFlakes({ ctx: context, entry, url, step }: FlakeWrite): boolean {
  const at = context.now();
  try {
    context.flakes.record(step.flakes.map((candidate): Flake => ({ ...candidate, head: step.record.head, pull: url, at })));
    return true;
  } catch (error) {
    log(`${entry.ticket.key}: the flakes of ${url} could not be recorded: ${messageOf(error)}`);
    return false;
  }
}
