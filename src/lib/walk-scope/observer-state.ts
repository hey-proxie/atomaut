/** The observer's state as it is found in the process: the wrapper's key, the state a wrapper holds, the `fs` functions as they were before any wrapper, and the mark of an unbounded read. */
import type * as fsModule from "node:fs";
import { createRequire } from "node:module";
import type * as workerThreadsModule from "node:worker_threads";

import type { Originals, WalkScopeState } from "../walk-scope.types.ts";
import { WHOLE_REPOSITORY } from "./allowlists-and-refusal.ts";

const require = createRequire(import.meta.url);
const fs: typeof fsModule = require("node:fs");
const workerThreads: typeof workerThreadsModule = require("node:worker_threads");

/** Registered, so a wrapper installed by one copy of this module is recognised by the other. Each wrapper holds the observer's state under it. */
export const OBSERVED = Symbol.for("agent-org.walk-scope: this function records before it calls through");

/** The `fs` functions as they were before the observer wrapped them: the installed observer's, or else the ones in place now. */
export function fsOriginals(): Originals {
  return installedState()?.originals ?? { realpath: fs.realpathSync.native, exists: fs.existsSync, stat: fs.statSync, readFile: fs.readFileSync };
}

/** The state of the observer that is installed in this process, read from a wrapper it put in place, or undefined when none is. */
export function installedState(): WalkScopeState | undefined {
  return Reflect.get(workerThreads.Worker, OBSERVED);
}

export const unbounded = (how: string) => `${WHOLE_REPOSITORY} -- ${how}`;
