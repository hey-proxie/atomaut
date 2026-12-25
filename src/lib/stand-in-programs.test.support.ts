/**
 * Test support: answer the programs a piece of code starts, in this process, so that a test whose stand-in `gh` or `git` only SUPPLIED AN ANSWER starts nothing. The answer is handed in at `node:child_process`
 * itself (`test-host/program-front.ts`), which every route to a program goes through (the plugin's `exec`, `execFileSync` in core), so what a test counts is what the code really asked for.
 *
 * STRICT: a program nobody answered fails the run, so nothing starts and nothing is silently refused. What the real program is given (its environment, its time limit) is for an end-to-end test.
 *
 * `spawn` (and `exec`, `execSync`, `fork`) is NOT fronted: a test whose code calls one starts the program, and it is counted as before.
 */
import childProcess from "node:child_process";
import { basename } from "node:path";
import { promisify } from "node:util";
import { answerProgramStarts, standInFront } from "../test-host/program-front.ts";

/** One program the code asked for. `file` is its base name, and `env` what the call gave it, else this process's. */
export type Asked = { file: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string; input: string };

/** What the program says. `status` is 0 when left out; `error` is the code of one that did not finish (`ETIMEDOUT`, `ENOENT`). */
export type Said = { status?: number; stdout?: string; stderr?: string; error?: string };

/** The stand-in: what `asked` is answered, or `undefined` for a program it does not know. */
export type StandIn = (asked: Asked) => Said | undefined;

type Options = { env?: NodeJS.ProcessEnv; cwd?: string | URL; input?: unknown; encoding?: string | null; stdio?: unknown };
type Answered = { status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; error?: NodeJS.ErrnoException };
type Answer = (file: string, args: readonly string[], options: Options) => Answered;
type Call = { args: string[]; options: Options; done?: (...said: unknown[]) => void };

/** `node:child_process` as it is at the moment of the call, for the stand-in's own unit test, which may not import it: every call it makes is answered. */
export const childProcessNow = childProcess;

/**
 * Runs `run` with every program it starts answered by `standIn`, and puts `node:child_process` back afterwards.
 * @param standIn what each program says
 * @param run the code under test, which may be asynchronous
 */
export async function answeringPrograms<T>(standIn: StandIn, run: () => T | Promise<T>): Promise<T> {
  const standing = stand(standIn);
  try {
    return await run();
  } finally {
    standing.restore();
    standing.refuseUnanswered();
  }
}

/**
 * {@link answeringPrograms} for code that is synchronous from end to end.
 * @param standIn what each program says
 * @param run the code under test
 */
export function answeringProgramsSync<T>(standIn: StandIn, run: () => T): T {
  const standing = stand(standIn);
  try {
    return run();
  } finally {
    standing.restore();
    standing.refuseUnanswered();
  }
}

/**
 * {@link answeringPrograms} for a whole test file: answers from now until the returned function is called, which also fails the file for a program nobody answered.
 * @param standIn what each program says
 */
export function standInForFile(standIn: StandIn): () => void {
  const standing = stand(standIn);
  return () => {
    standing.restore();
    standing.refuseUnanswered();
  };
}

function stand(standIn: StandIn): { restore: () => void; refuseUnanswered: () => void } {
  standInFront();
  const unanswered: string[] = [];
  const restore = answerProgramStarts(replacements((file, args, options) => answered(standIn, unanswered, askedOf(file, args, options))));
  return { restore, refuseUnanswered: () => refuse(unanswered) };
}

function refuse(unanswered: string[]): void {
  if (unanswered.length > 0) throw new Error(`no stand-in answered: ${unanswered.join("; ")}`);
}

function askedOf(file: string, args: readonly string[], options: Options): Asked {
  return { file: basename(file), args: [...args], env: options.env ?? process.env, cwd: String(options.cwd ?? process.cwd()), input: String(options.input ?? "") };
}

function answered(standIn: StandIn, unanswered: string[], asked: Asked): Answered {
  const said = standIn(asked);
  if (said === undefined) {
    unanswered.push(`${asked.file} ${asked.args.join(" ")}`);
    return { status: 127, signal: null, stdout: "", stderr: "no stand-in" };
  }
  const signal = said.error === "ETIMEDOUT" ? "SIGTERM" : null;
  return { status: said.error === undefined ? (said.status ?? 0) : null, signal, stdout: said.stdout ?? "", stderr: said.stderr ?? "", ...failedToRun(asked, said.error) };
}

function failedToRun(asked: Asked, code: string | undefined): { error?: NodeJS.ErrnoException } {
  return code === undefined ? {} : { error: Object.assign(new Error(`spawnSync ${asked.file} ${code}`), { code }) };
}

const asOutput = (text: string, options: Options): string | Buffer => (options.encoding && options.encoding !== "buffer" ? text : Buffer.from(text));

function replacements(answer: Answer): Record<string, unknown> {
  return { spawnSync: spawnSyncBy(answer), execFileSync: execFileSyncBy(answer), execFile: execFileBy(answer) };
}

function spawnSyncBy(answer: Answer): unknown {
  return (file: string, ...rest: unknown[]) => {
    const { args, options } = callOf(rest);
    const said = answer(file, args, options);
    return { pid: 0, signal: said.signal, status: said.status, ...outputOf(said, options), ...(said.error ? { error: said.error } : {}) };
  };
}

/** The streams of a synchronous call's result, as `options` ask for them: a program `said` not to be there has none. */
function outputOf(said: Answered, options: Options): { stdout?: string | Buffer; stderr?: string | Buffer; output: unknown[] | null } {
  if (said.error?.code === "ENOENT") return { stdout: undefined, stderr: undefined, output: null };
  const stdout = asOutput(said.stdout, options);
  const stderr = asOutput(said.stderr, options);
  return { stdout, stderr, output: [null, stdout, stderr] };
}

/** The arguments and options of a call: `rest` is what follows the program, where either may be left out, as `node:child_process` allows. */
function callOf(rest: unknown[]): Call {
  const args = Array.isArray(rest[0]) ? (rest.shift() as string[]) : [];
  const done = typeof rest.at(-1) === "function" ? (rest.pop() as Call["done"]) : undefined;
  return { args, options: (rest[0] ?? {}) as Options, done };
}

function execFileSyncBy(answer: Answer): unknown {
  return (file: string, ...rest: unknown[]) => {
    const { args, options } = callOf(rest);
    const said = answer(file, args, options);
    letThrough(said, options);
    if (said.status === 0) return asOutput(said.stdout, options);
    throw thrownBy([file, ...args].join(" "), said, options);
  };
}

/** The stderr of `said` that a synchronous call whose `options` name no `stdio` lets through to this process's, as node does. */
function letThrough(said: Answered, options: Options): void {
  if (options.stdio === undefined && said.stderr !== "") process.stderr.write(said.stderr);
}

function thrownBy(command: string, said: Answered, options: Options): Error {
  const failed = said.error ?? new Error(`Command failed: ${command}\n${said.stderr}`);
  const { stdout, stderr } = outputOf(said, options);
  return Object.assign(failed, { status: said.status, signal: said.signal, stdout, stderr, ...(said.error ? { error: said.error } : {}) });
}

/** `execFile`, answered by `answer`, whose callback is called on a later turn as a real child's is, and which `promisify` answers `{ stdout, stderr }` as the real one does. */
function execFileBy(answer: Answer): unknown {
  const start = (file: string, ...rest: unknown[]) => {
    const { args, options, done } = callOf(rest);
    const said = answer(file, args, { encoding: "utf8", ...options });
    setImmediate(() => done?.(failureOfAsync([file, ...args].join(" "), said), said.stdout, said.stderr));
    return { pid: 0, stdin: { end: () => {} }, on: () => {}, kill: () => true };
  };
  return Object.assign(start, { [promisify.custom]: promised(start) });
}

function failureOfAsync(command: string, said: Answered): Error | null {
  if (said.status === 0) return null;
  if (said.error?.code === "ENOENT") return Object.assign(said.error, { message: said.error.message.replace("spawnSync ", "spawn ") });
  if (said.error?.code === "ETIMEDOUT") return cutOff(command, said);
  return said.error ?? Object.assign(new Error(`Command failed: ${command}\n${said.stderr}`), { code: said.status, killed: false, signal: said.signal });
}

/** `execFile`'s error for `command` when its time limit ended the child `said` tells of: it has no code, and says it was killed. */
function cutOff(command: string, said: Answered): Error {
  return Object.assign(new Error(`Command failed: ${command}\n${said.stderr}`), { code: null, killed: true, signal: said.signal });
}

function promised(start: (file: string, ...rest: unknown[]) => unknown): unknown {
  return (file: string, ...rest: unknown[]) => new Promise((done, fail) => {
    start(file, ...rest, (error: Error | null, stdout: string, stderr: string) => (error ? fail(Object.assign(error, { stdout, stderr })) : done({ stdout, stderr })));
  });
}
