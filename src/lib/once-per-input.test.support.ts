/** Test support: one start of a program for each distinct input, its result shared by the tests that read different things from it. */
import type { KnownResult, OncePerInputRun } from "./once-per-input.test.support.types.ts";

/**
 * `run`, called once for each distinct input; the input is compared by its JSON, so everything that changes the run must be in it, and no test may change the result.
 * @param run what starts the program
 */
export function oncePerInput<Input extends unknown[], Result>(run: OncePerInputRun<Input, Result>): OncePerInputRun<Input, Result> {
  const ran = new Map<string, KnownResult<Result>>();
  return (...input) => {
    const key = JSON.stringify(input);
    const known = ran.get(key) ?? { result: run(...input) };
    ran.set(key, known);
    return known.result;
  };
}
