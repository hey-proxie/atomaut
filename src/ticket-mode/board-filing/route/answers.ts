// @ts-check
/**
 * What a filing route answers: a refusal, or the sentences and groups of what was done.
 */
import type { HeldEntry } from "../held/held.types.ts";
import type { Answer, DoneAction, FilingActionView } from "../route.types.ts";

export const refuse = (status: number, error: string): Answer => [status, { error }];

/**
 * The answer to an action on each of `done`: a sentence for each, on a line of its own, and the groups. `group` is the first, as a caller that names one filing reads it. PURE.
 * @param done what was done to each group, at least one
 */
export const answerFor = (done: readonly DoneAction[]): Answer =>
  [200, { sentence: done.map(({ sentence }) => sentence).join("\n"), group: done[0].group, groups: done.map(({ group }) => group) } satisfies FilingActionView];

/**
 * The sentence that refuses a filing about another board's repository.
 * @param entry the filing held as `moved`
 */
export const movedRefusal = (entry: HeldEntry): string => `${entry.id} belongs to another board's repository and is not filed here, so dismiss it once that board has it`;
