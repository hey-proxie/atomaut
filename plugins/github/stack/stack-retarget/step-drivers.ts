import type { AsyncGh, Gh } from "../../index.types.ts";
import type { GhAnswer, Step } from "./steps.types.ts";

/**
 * Runs `steps` against a synchronous `gh`.
 * @param steps the steps to run
 * @param gh the synchronous `gh` the calls go through
 */
export function driven<T>(steps: Step<T>, gh: Gh): T {
  let next = steps.next();
  while (!next.done) next = resumed(steps, answerOf(next.value, gh));
  return next.value;
}

/**
 * What `gh` printed for `args`, or the `failure` it threw.
 * @param arguments_ the arguments of the `gh` call
 * @param gh the synchronous `gh`
 */
function answerOf(arguments_: string[], gh: Gh): GhAnswer {
  try {
    return { printed: gh(arguments_) };
  } catch (error) {
    return { failure: error };
  }
}

/**
 * The `steps` after `answer`: they are handed what `gh` printed, or the error it threw, at the call they waited on.
 * @param steps the steps to resume
 * @param answer what `gh` printed, or the failure it threw
 */
function resumed<T>(steps: Step<T>, answer: GhAnswer): IteratorResult<string[], T> {
  return "failure" in answer ? steps.throw(answer.failure) : steps.next(answer.printed);
}

/**
 * Runs `steps` against an asynchronous `gh`, so the process is not held still while it runs.
 * @param steps the steps to run
 * @param gh the asynchronous `gh` the calls go through
 */
export async function drivenAsync<T>(steps: Step<T>, gh: AsyncGh): Promise<T> {
  let next = steps.next();
  while (!next.done) next = resumed(steps, await answerOfAsync(next.value, gh));
  return next.value;
}

/**
 * {@link answerOf} for `arguments_`, through an asynchronous `gh`.
 * @param arguments_ the arguments of the `gh` call
 * @param gh the asynchronous `gh`
 */
async function answerOfAsync(arguments_: string[], gh: AsyncGh): Promise<GhAnswer> {
  try {
    return { printed: await gh(arguments_) };
  } catch (error) {
    return { failure: error };
  }
}
