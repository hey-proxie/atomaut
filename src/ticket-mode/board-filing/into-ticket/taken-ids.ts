// @ts-check
/**
 * The held ids in use (HEY-674), so the filing pass and a call that puts findings into a ticket never both file one. In memory: the pass and every route that writes run on the board's own thread, and a restart ends both.
 */
import type { Run, TakenBy } from "./into-ticket.types.ts";

/** The ids in use of each board, by its state directory. */
const inUse = new Map<string, Map<string, TakenBy>>();

/**
 * Take every one of `ids` for `by`, or none: false when one is in use.
 * @param stateDirectory the board's state directory
 * @param ids held ids
 * @param by who takes them
 */
export function didTake(stateDirectory: string, ids: readonly string[], by: "pass" | "call"): boolean {
  const taken = idsOf(stateDirectory);
  if (ids.some((id) => taken.has(id))) return false;
  for (const id of ids) taken.set(id, by);
  return true;
}

function idsOf(stateDirectory: string): Map<string, TakenBy> {
  const ids = inUse.get(stateDirectory) ?? new Map<string, TakenBy>();
  inUse.set(stateDirectory, ids);
  return ids;
}

/**
 * `run`, letting go of `ids` when it throws; what it answers says whether they stay taken.
 * @param stateDirectory the board's state directory
 * @param ids ids the caller took
 * @param run what is done with them
 */
export async function releasingOnThrow<Result>(stateDirectory: string, ids: readonly string[], run: Run<Result>): Promise<Result> {
  try {
    return await run();
  } catch (error) {
    release(stateDirectory, ids);
    throw error;
  }
}

/**
 * `run`, letting go of `ids` once it has ended.
 * @param stateDirectory the board's state directory
 * @param ids ids the caller took
 * @param run what is done with them
 */
export async function releasingAfter(stateDirectory: string, ids: readonly string[], run: Run<void>): Promise<void> {
  try {
    await run();
  } finally {
    release(stateDirectory, ids);
  }
}

/**
 * Let go of `ids`.
 * @param stateDirectory the board's state directory
 * @param ids ids the caller took
 */
export function release(stateDirectory: string, ids: readonly string[]): void {
  for (const id of ids) idsOf(stateDirectory).delete(id);
}

/**
 * `answer`, once `ids` are let go: what a call that wrote nothing answers.
 * @param stateDirectory the board's state directory
 * @param ids ids the caller took
 * @param answer what is answered
 */
export function releasedWith<Answered>(stateDirectory: string, ids: readonly string[], answer: Answered): Answered {
  release(stateDirectory, ids);
  return answer;
}

/**
 * Note that the marks of `ids` are written: they stay in use until a pass reads the marks, since a pass that started before holds the old ones.
 * @param stateDirectory the board's state directory
 * @param ids ids a call took and marked
 */
export function noteWritten(stateDirectory: string, ids: readonly string[]): void {
  for (const id of ids) idsOf(stateDirectory).set(id, "written");
}

/**
 * A pass is about to read the marks: every id whose mark is written is free, as the pass will see the mark.
 * @param stateDirectory the board's state directory
 */
export function passReadsMarks(stateDirectory: string): void {
  const taken = idsOf(stateDirectory);
  for (const [id, by] of taken) if (by === "written") taken.delete(id);
}
