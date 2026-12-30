/** Puts the observer in place: a wrapper over each observed function, each holding the state its records go into. */
import { createRequire, syncBuiltinESMExports } from "node:module";
import type * as workerThreadsModule from "node:worker_threads";

import type { ObservedFunction, WalkScopeState } from "../walk-scope.types.ts";
import { isFunction } from "./call-arguments.ts";
import { beyondFsObservations, fsObservations } from "./observed-routes.ts";
import { observedVersionOf } from "./observed-wrapper.ts";
import { OBSERVED, unbounded } from "./observer-state.ts";

const require = createRequire(import.meta.url);
const workerThreads: typeof workerThreadsModule = require("node:worker_threads");

/** Every route to the tree is recorded here or listed in `NOT_WRAPPED` with why it cannot read unseen, and the product's `declared-walk-scope.test.ts`, which is not in this repository, failed on any route that was neither. What this cannot see, such as a computed `import()`, a `ChildProcess` built by hand or a builtin outside `DECLARER_BUILTINS`, is refused in a declaring guard's own first-party import closure, which trusts third-party code not to do these. Named ESM imports are a snapshot of a builtin's exports, so `syncBuiltinESMExports` re-points them at the wrappers. `state` is what every wrapper records into and holds. */
export function install(state: WalkScopeState) {
  for (const [owner, name, record, after] of [...fsObservations(state), ...beyondFsObservations(state)]) {
    const original: unknown = Reflect.get(owner, name);
    if (isFunction(original)) Object.assign(owner, { [name]: markObserved(observedVersionOf(original, record, after), state) });
  }
  observeWorkers(state);
  syncBuiltinESMExports();
}

/** `observed`, marked as one of the observer's wrappers by holding `state`. */
function markObserved(observed: ObservedFunction, state: WalkScopeState): ObservedFunction {
  Object.defineProperty(observed, OBSERVED, { value: state });
  return observed;
}

/** Replaces `Worker` with one that records, as it starts, that a worker thread's reads are not visible here. The start is recorded into `state`. */
function observeWorkers(state: WalkScopeState) {
  const { Worker } = workerThreads;
  workerThreads.Worker = class ObservedWorker extends Worker {
    constructor(...arguments_: ConstructorParameters<typeof Worker>) {
      state.observedReads.add(unbounded("a worker thread, whose reads are not visible here"));
      super(...arguments_);
    }
  };
  Object.defineProperty(workerThreads.Worker, OBSERVED, { value: state });
}
