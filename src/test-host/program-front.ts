/**
 * A stand in front of `node:child_process` that a unit test can answer a program start through, so that the program is not started (`lib/stand-ins/stand-in-programs.test.support.ts`). Until something answers, every
 * call goes to what was there before, unchanged.
 *
 * IT IS PUT THERE BY A SETUP FILE (`program-front-setup.ts`), and not when a test asks: the test runner's bundle gives a module the functions that are there when it is first loaded. It goes in front of the
 * count (`test-spawn-count-preload.ts`), so a program that is answered is not counted as started, and one that is not answered is counted as before.
 * A file run under plain `node --test` has no setup file, and there the stand-in support puts it there when first asked: named imports are live.
 */
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";
import { promisify } from "node:util";

import type { Answering, AnsweringNow, Restore, Start, State } from "./program-front.types.ts";

/** On `globalThis`, since a setup file and a test file are bundled apart and each gets its own copy of this module. */
const STATE = Symbol.for("atomaut.program-front");

const state = (): State => {
  const held = globalThis as Record<symbol, State | undefined>;
  return (held[STATE] ??= {});
};

/**
 * Makes `answering` answer every start from now on; returns what puts the one before it back.
 * @param answering the replacement of each function
 * @param started the programs, by name, that are started all the same
 */
export function answerProgramStarts(answering: Answering, started: readonly string[] = []): Restore {
  const held = state();
  const before = { answering: held.answering, started: held.started };
  Object.assign(held, { answering, started });
  return () => void Object.assign(held, before);
}

/** Puts the stand in front of the functions this repository starts programs with, once. */
export function standInFront(): void {
  if (state().standing) return;
  state().standing = true;
  const target = childProcess as unknown as Record<string, Start>;
  for (const name of ["spawnSync", "execFileSync", "execFile"]) target[name] = fronting(name, target[name]!);
  syncBuiltinESMExports();
}

function fronting(name: string, original: Start): Start {
  const answeringNow: AnsweringNow = (program) => (isStarted(program) ? original : ((state().answering?.[name] as Start | undefined) ?? original));
  const front: Start = (...commandArguments) => answeringNow(commandArguments[0])(...commandArguments);
  return Object.assign(front, promisedBy(original, answeringNow));
}

/** Whether `program`, the first argument of a call, is one that is started although the others are answered. */
function isStarted(program: unknown): boolean {
  return state().started?.includes(basename(String(program))) ?? false;
}

/** `promisify` of the front of `original` answers as the function `answeringNow` gives does. */
function promisedBy(original: object, answeringNow: AnsweringNow): object {
  if (!Reflect.has(original, promisify.custom)) return {};
  const custom = promisify.custom as symbol;
  return { [custom]: (...commandArguments: unknown[]) => (answeringNow(commandArguments[0]) as unknown as Record<symbol, Start>)[custom]!(...commandArguments) };
}
