/** The wrapper the observer puts in a function's place: it records before it calls through, and stands in for the original in every other way. */
import type { AnswerRecorder, CallRecorder, ObservedFunction, ThrowReport } from "../walk-scope.types.ts";

/**
 * A wrapper of `original` that records before it calls through -- or, given `after`, once it has returned or thrown, for the calls whose answer is what was read (`_resolveFilename`, `findPackageJSON`). Own properties are carried across: `realpathSync.native` is called directly, and `exists` keeps a `util.promisify.custom`.
 * @param original the function the wrapper calls through
 * @param record what to record of each call, before it is made
 * @param after receives the call's answer once it has returned or thrown: undefined when the call threw
 */
export function observedVersionOf(original: ObservedFunction, record: CallRecorder, after?: AnswerRecorder): ObservedFunction {
  const observed = observingWrapper(original, record, after);
  carryOwnProperties(observed, original);
  return observed;
}

function observingWrapper(original: ObservedFunction, record: CallRecorder, after?: AnswerRecorder) {
    return function observed(this: unknown, ...arguments_: unknown[]) {
    record(arguments_);
    if (!after) return original.apply(this, arguments_);
    const result = applyReportingThrow(original, this, { args: arguments_, after });
    after(arguments_, result);
    return result;
  };
}

const CARRIED_OVER_SKIPPED = new Set<PropertyKey>(["length", "name", "prototype"]);

function carryOwnProperties(observed: ObservedFunction, original: ObservedFunction) {
  for (const key of Reflect.ownKeys(original)) {
    if (CARRIED_OVER_SKIPPED.has(key)) continue;
    Object.defineProperty(observed, key, (Object.getOwnPropertyDescriptor(original, key) as PropertyDescriptor));
  }
}

/**
 * Calls `original`, and when it throws, reports that to `after` before the error is rethrown: a throw is recorded, never swallowed.
 * @param original the function the wrapper calls through
 * @param bound the `this` it is called with
 * @param call the call's arguments, and the callback that receives its answer
 * @param call.args the arguments of the call
 * @param call.after receives an undefined answer when the call threw
 */
function applyReportingThrow(original: ObservedFunction, bound: unknown, { args, after }: ThrowReport): unknown {
  try {
    return original.apply(bound, args);
  } catch (error) {
    after(args, undefined);
    throw error;
  }
}
