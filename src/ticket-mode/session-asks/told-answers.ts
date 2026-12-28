/**
 * Which of the session's answers a run's worker has been told (HEY-405): the board marks each as it hands it over, so one the worker never got goes with its next wake, and one it has is not handed over again.
 * The record is `session-answers.json`, read from disk each time, so it holds across a restart. Each change loads and saves without an `await` between, on the board's one thread.
 *
 * @module
 */
// @ts-check

import { attempt } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { messageOf } from "../pool/pool-state.ts";
import { isUntold, loadAnswers, saveAnswers } from "./session-answers.ts";
import type { AnswerRecord } from "./session-answers.types.ts";
import type { HandOver, WakingRun } from "./told-answers.types.ts";

/**
 * Marks the answers the worker of `run` has not been told as handed over now. A record that cannot be read or written refuses a wake that carries an answer, which could otherwise be handed over twice;
 * one that carries none is sent as it is, and the failure said.
 * @param run the run being woken
 */
export function handOver(run: WakingRun): HandOver {
  const read = attempt(() => untoldAnswers(loadAnswers(run.path).answers, run.keys, run.since));
  if (!read.ok) return unrecorded(run, read.error, run.worded);
  const marked = attempt(() => setToldAt(run.path, read.value, run.now));
  return marked.ok ? { answers: read.value } : unrecorded(run, marked.error, [...run.worded, ...read.value]);
}

/** What a wake that `carried` these answers does when the record of `run` failed with `error`. */
function unrecorded(run: WakingRun, error: unknown, carried: readonly unknown[]): HandOver {
  const why = `the session's answers, ${run.path}, could not be recorded as told: ${messageOf(error)}`;
  if (carried.length > 0) return { refusal: why };
  run.say(why);
  return { answers: [] };
}

/**
 * Marks `answers` untold again after herdr refused their prompt, so the retry carries them. A failure is said.
 * @param run the run whose wake was refused
 * @param answers the records the refused prompt carried
 */
export function takeBack(run: WakingRun, answers: readonly AnswerRecord[]): void {
  const taken = attempt(() => setToldAt(run.path, answers, null));
  if (!taken.ok) run.say(`the session's answers could not be marked untold again, so they are not sent again: ${messageOf(taken.error)}`);
}

/**
 * The answers the worker of a run has not been told, oldest first. PURE.
 * @param answers the recorded answers
 * @param keys the tickets of the run
 * @param since when the run first started
 */
export const untoldAnswers = (answers: readonly AnswerRecord[], keys: readonly string[], since: number): AnswerRecord[] =>
  answers.filter((answer) => keys.includes(answer.key) && isUntold(answer, since)).toSorted((a, b) => a.answeredAt - b.answeredAt);

const recordId = ({ key, ask, at }: AnswerRecord): string => JSON.stringify([key, ask, at]);

/**
 * Record when each of `answers` was handed to the worker, or null to take that back. It THROWS when the file cannot be read or written.
 * @param path the answers file
 * @param answers the records to mark
 * @param toldAt when they were handed over, or null
 */
export function setToldAt(path: string, answers: readonly AnswerRecord[], toldAt: number | null): void {
  if (answers.length === 0) return;
  const marked = new Set(answers.map(recordId));
  saveAnswers(path, { answers: loadAnswers(path).answers.map((answer) => (marked.has(recordId(answer)) ? withToldAt(answer, toldAt) : answer)) });
}

/**
 * `answer` handed over at `toldAt`, or untold again when that is null.
 * @param answer the recorded answer
 * @param toldAt when it was handed over, or null
 */
function withToldAt(answer: AnswerRecord, toldAt: number | null): AnswerRecord {
  const rest = withoutKeys(answer, "toldAt", "isUntold");
  return toldAt === null ? { ...rest, isUntold: true } : { ...rest, toldAt };
}
