/**
 * Starting builders and reviewers together: what stops a start, and what is written before and after each one.
 */
import type { Answered, Batch, Program, Result, Running, Stage, StageRecord, Starting } from "./competition.types.ts";
import { saveRecord } from "./record.ts";

/** A program given less than this is not worth starting. */
const LEAST_USD = 0.01;
const MINUTE_MS = 60_000;

/**
 * The answers to a batch: those the record already holds, and those of the programs started now.
 * A program that throws is lost: the others still end and are recorded, and then it THROWS.
 * @param stage what runs the competition
 * @param record the competition's record, which is added to and saved
 * @param batch who is asked, and what each may spend
 * @param batch.asks the programs, by name
 * @param batch.shareOf the dollars each one still to start may spend
 */
export async function answersTo(stage: Stage, record: StageRecord, { asks, shareOf }: Batch): Promise<Answered> {
  const answers = () => asks.map(({ key }) => record.programs.findLast((program) => program.key === key && program.end !== null)?.end?.answer);
  const toStart = asks.filter((_, at) => answers()[at] === undefined);
  if (toStart.length === 0) return { answers: answers() };
  const halt = haltOf(stage);
  if (halt !== undefined) return { answers: answers(), stop: halt };
  if (stage.now() - record.startedAt >= stage.limits.maxMinutes * MINUTE_MS) return { answers: answers(), spent: "maxMinutes is spent" };
  const shareUsd = shareOf(record, toStart.length);
  if (shareUsd < LEAST_USD) return { answers: answers(), spent: "maxUsd is spent" };
  await started(stage, record, { toStart, shareUsd });
  return { answers: answers(), stop: haltOf(stage) };
}

/** What ends the competition of `stage` whatever it has found: the ticket was removed (`cancelled`), or the strategy was turned off (`isOn`). */
export function haltOf({ cancelled, isOn }: Stage): Result | undefined {
  if (cancelled.aborted) return { kind: "cancelled", reason: "the ticket was removed" };
  return isOn() ? undefined : { kind: "ordinary", reason: "the competitive strategy is off" };
}

/** Starts each ask of `toStart` with its share, `shareUsd`, which the `record` of `stage` holds before any of them runs. */
async function started(stage: Stage, record: StageRecord, { toStart, shareUsd }: Starting): Promise<void> {
  const programs = toStart.map(({ key }): Program => ({ key, shareUsd, end: null }));
  record.programs.push(...programs);
  await saveRecord(stage.recordPath, record);
  const runs = await Promise.allSettled(toStart.map((ask, at) => ran(stage, record, { ask, program: programs[at] })));
  const lost = runs.find((run) => run.status === "rejected");
  if (lost !== undefined && haltOf(stage) === undefined) throw lost.reason;
}

/**
 * Runs one program to its end and writes what it answered and used. One the ticket's removal or the switch reaches first is not started, and costs nothing.
 * @param stage what runs the competition
 * @param record the competition's record
 * @param running the program's entry in the record, and what starts it
 * @param running.ask what starts it
 * @param running.program its entry in the record
 */
async function ran(stage: Stage, record: StageRecord, { ask, program }: Running): Promise<void> {
  if (haltOf(stage) === undefined) await ended(stage, { ask, program });
  else record.programs.splice(record.programs.indexOf(program), 1);
  await saveRecord(stage.recordPath, record);
}

/** Starts the program of `ask`, and puts what it answered, used and took by the clock `now` in its entry, `program`. */
async function ended({ now }: Stage, { ask, program }: Running): Promise<void> {
  const from = now();
  const used = await ask.start(program.shareUsd);
  Object.assign(program, { end: { ...used, ms: now() - from } });
}
