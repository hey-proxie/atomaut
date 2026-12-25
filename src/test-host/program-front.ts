/**
 * A stand in front of `node:child_process` that a unit test can answer a program start through, so that the program is not started (`lib/stand-in-programs.test.support.ts`). Until something answers, every
 * call goes to what was there before, unchanged.
 *
 * IT IS PUT THERE BY A SETUP FILE (`program-front-setup.ts`), and not when a test asks: the test runner's bundle gives a module the functions that are there when it is first loaded. It goes in front of the
 * count (`test-spawn-count-preload.ts`), so a program that is answered is not counted as started, and one that is not answered is counted as before.
 * A file run under plain `node --test` has no setup file, and there the stand-in support puts it there when first asked: named imports are live.
 */
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";

type Start = (...args: unknown[]) => unknown;

/** The replacements of the functions that start a program, by name. */
export type Answering = Readonly<Record<string, unknown>>;

/** On `globalThis`, since a setup file and a test file are bundled apart and each gets its own copy of this module. */
const STATE = Symbol.for("atomaut.program-front");
type State = { answering?: Answering; standing?: boolean };

const state = (): State => ((globalThis as unknown as { [STATE]?: State })[STATE] ??= {});

/**
 * Makes `answering` answer every start from now on; returns what puts the one before it back.
 * @param answering the replacement of each function
 */
export function answerProgramStarts(answering: Answering): () => void {
  const held = state();
  const before = held.answering;
  held.answering = answering;
  return () => void (held.answering = before);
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
  const answeringNow = (): Start => (state().answering?.[name] as Start | undefined) ?? original;
  const front: Start = (...args) => answeringNow()(...args);
  return Object.assign(front, promisedBy(original, answeringNow));
}

/** `promisify` of the front of `original` answers as the function `answeringNow` gives does. */
function promisedBy(original: object, answeringNow: () => object): object {
  if (!(promisify.custom in original)) return {};
  const custom = promisify.custom as symbol;
  return { [custom]: (...args: unknown[]) => (answeringNow() as Record<symbol, Start>)[custom]!(...args) };
}
