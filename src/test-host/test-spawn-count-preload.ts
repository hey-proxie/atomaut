/**
 * rstest setup and `node --import` preload: every program this node process starts leaves one line, `[program, arguments]`, in the file of the test it runs for (`test-spawn-limit.ts` reads them).
 *
 * NOTHING HERE MAY CHANGE WHAT A TEST SEES: the original runs and its result or throw comes back untouched, and a line that cannot be written is dropped. `exec`, `execFile` and `fork` start their
 * child through `ChildProcess.prototype.spawn`, so they are counted there and keep their own identity and `util.promisify` form.
 * It loads into every node process a test starts, so it imports built-ins alone.
 */
import childProcess from "node:child_process";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";

import type { SpawnedOptions, SpawningPrototype, Start, State, Told } from "./test-spawn-count-preload.types.ts";

/** `1` asks for the count; the globalSetup replaces it with the run root it counts, so that no run started from inside this one counts again. */
export const SPAWN_LIMIT_ENV = "ATOMAUT_SPAWN_LIMIT";

/** The directory of the counts of the run at `runRoot`: beside it and not in it, where `private-temporary.ts` would report it as a test's leak. */
export const countsDirectory = (runRoot: string): string => `${runRoot}.spawns`;

/** On `globalThis`, since this file is loaded twice under two URLs (required by a test's setup, and preloaded): one patch, and the newest file to count into. */
const STATE = Symbol.for("atomaut.test-spawn-count");
/** Enough words to name a `git` subcommand behind its `-c` settings, and short enough that a line is one atomic append. */
const WORDS_KEPT = 16;
const WORD_CHARS = 120;

const cut = (word: unknown): string => String(word).slice(0, WORD_CHARS);

/**
 * Counts every program this process starts from now on into `path`; a later call only moves where the lines go.
 * @param path the file each line is appended to
 */
export function countSpawnsInto(path: string): void {
  const marked = globalThis as unknown as Record<typeof STATE, State | undefined>;
  const existing = marked[STATE];
  if (existing) {
    existing.into = path;
    return;
  }
  const state: State = (marked[STATE] = { into: path });
  countAsynchronous(state);
  countSynchronous(state);
}

function countSynchronous(state: State): void {
  const target = childProcess as unknown as Record<string, Start>;
  for (const name of ["spawnSync", "execFileSync", "execSync"]) {
    target[name] = counting(target[name], ([file, argv]) => record(state, file, argv));
  }
  syncBuiltinESMExports();
}

/** `original`, recorded first by what `told` reads from its arguments. */
function counting(original: Start, told: Told): Start {
  const counted: Start = function (this: unknown, ...callArguments) {
    told(callArguments);
    return original.apply(this, callArguments);
  };
  return Object.defineProperties(counted, { name: { value: original.name }, length: { value: original.length } });
}

function record(state: State, file: unknown, argv: unknown): void {
  const words = Array.isArray(argv) ? argv.slice(0, WORDS_KEPT).map(cut) : [];
  try {
    appendFileSync(state.into, `${JSON.stringify([cut(file), words])}\n`);
  } catch {
    // the run has ended and taken the file, or the caller is sandboxed: the test must see no difference
  }
}

/** Counts the asynchronous starts into `state`'s file; `options.args` begins with `argv0`, which is the program again. */
function countAsynchronous(state: State): void {
  const prototype = childProcess.ChildProcess.prototype as unknown as SpawningPrototype;
  prototype.spawn = counting(prototype.spawn, ([options]) => recordSpawned(state, options));
}

const isSpawnedOptions = (options: unknown): options is SpawnedOptions => typeof options === "object" && options !== null;

function recordSpawned(state: State, options: unknown): void {
  const { file, args } = isSpawnedOptions(options) ? options : {};
  record(state, file, Array.isArray(args) ? args.slice(1) : undefined);
}

const into = new URL(import.meta.url).searchParams.get("into");
if (into) countSpawnsInto(into);
