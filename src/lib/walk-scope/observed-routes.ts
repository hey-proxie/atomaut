/** Which functions of the builtins the observer replaces, and what it records of a call of each. */
import type * as childProcessModule from "node:child_process";
import type * as fsModule from "node:fs";
import { createRequire, type Module } from "node:module";
import type nodeTestModule from "node:test";

import type { Observation, ObservationHandlers, WalkScopeState } from "../walk-scope.types.ts";
import { optionsOf } from "./call-arguments.ts";
import { unbounded } from "./observer-state.ts";
import { recordBuiltinRequest, recordGlob, recordListing, recordPackageLookup, recordRead, recordResolution } from "./record-paths.ts";
import { recordCommandLine, recordSpawn } from "./record-processes.ts";

const require = createRequire(import.meta.url);
/** Loaded through `require`, so each is the object whose functions the observer replaces, not an ES module's frozen view of it. */
const fs: typeof fsModule = require("node:fs");
const childProcess: typeof childProcessModule = require("node:child_process");
const nodeTest: typeof nodeTestModule = require("node:test");
const moduleApi: typeof Module = require("node:module");

/** Each takes the path it reads first; `cp` walks its source, so it lists. */
const LISTS = ["readdir", "opendir", "cp"];

const READS = ["readFile", "stat", "lstat", "access", "open", "realpath", "readlink", "exists", "statfs",
  "copyFile", "rename", "link", "watch"];

const whole = (state: WalkScopeState, how: string) => () => { state.observedReads.add(unbounded(how)); };

/** What a call of each `fs` function reads: a read, a listing, or a glob. Each records into `state`. */
const fsRecorders = (state: WalkScopeState): ObservationHandlers => ({
  read: ([target]: unknown[]) => recordRead(state, target),
  list: ([target]: unknown[]) => recordListing(state, target),
  glob: ([pattern, options]: unknown[]) => recordGlob(state, pattern, optionsOf(options)),
});

/** The `fs` functions to observe, each with what a call of it reads. Their reads go into `state`. */
export function* fsObservations(state: WalkScopeState): Generator<Observation> {
  const recorders = fsRecorders(state);
  for (const owner of [fs, fs.promises]) yield* ownerObservations(owner, recorders);
  for (const name of ["createReadStream", "openAsBlob", "watchFile"]) yield [fs, name, recorders.read];
  yield* childProcessObservations(state);
}

/** The `child_process` functions to observe, each with what a call of it reads. Their reads go into `state`. */
function* childProcessObservations(state: WalkScopeState): Generator<Observation> {
  for (const name of ["execFileSync", "spawnSync", "execFile", "spawn", "fork"]) {
    yield [childProcess, name, ([file, ...rest]) => (recordSpawn(state, name === "fork" ? process.execPath : file, rest))];
  }
  for (const name of ["exec", "execSync"]) {
    yield [childProcess, name, ([command, options]) => recordCommandLine(state, command, optionsOf(options))];
  }
}

function* ownerObservations(owner: Observation[0], { read, list, glob }: ObservationHandlers): Generator<Observation> {
  for (const name of LISTS) { yield [owner, name, list]; yield [owner, `${name}Sync`, list]; }
  for (const name of READS) { yield [owner, name, read]; yield [owner, `${name}Sync`, read]; }
  yield [owner, "glob", glob];
  yield [owner, "globSync", glob];
}

/**
 * The allowlisted builtins' surface beyond `fs` and `child_process`: each call that starts something the observer cannot see, or reads a path through an internal binding. `process.loadEnvFile`, `dlopen` and `findPackageJSON` read through internal bindings, so they are wrapped as reads; `process.binding`, `execve`, loader hooks and builtins outside `DECLARER_BUILTINS` are the whole repository.
 * @param state the observer's state, which the reads go into
 */
export function* beyondFsObservations(state: WalkScopeState): Generator<Observation> {
  yield [nodeTest, "run", whole(state, "node:test's run(), whose child processes are started by Node's internal spawn")];
  yield [process, "loadEnvFile", ([path = ".env"]) => recordRead(state, path)];
  yield [process, "dlopen", ([, filename]) => recordRead(state, filename)];
  yield [process, "execve", whole(state, "process.execve, which replaces this process")];
  for (const name of ["binding", "_linkedBinding"]) yield [process, name, whole(state, `process.${name}, Node's raw internals`)];
  yield [process, "getBuiltinModule", (arguments_) => recordBuiltinRequest(state, arguments_)];
  yield [moduleApi, "_resolveFilename", () => {}, (arguments_, resolved) => recordResolution(state, arguments_, resolved)];
  yield [moduleApi, "findPackageJSON", () => {}, (_arguments, found) => recordPackageLookup(state, found)];
  for (const name of ["register", "registerHooks"]) yield [moduleApi, name, whole(state, `module.${name}, a loader hook`)];
}
