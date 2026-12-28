/** Test support: run a command's own entry function in this process and read what a program would have shown, its two streams and its exit code, so that no program is started. */
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { serialize } from "node:v8";

import type { CommandRun, CrashingRun, Environment, ProgramRun, ProgramStart, Ran, Said, Undo } from "./in-process-command.test.support.types.ts";

/**
 * Runs `run` with `environment` laid over this process's environment, and puts the environment, the streams and the exit code back afterwards.
 * @param run the command's entry; a number it returns is its exit code, else `process.exitCode` is
 * @param environment variables to set for the run, where `undefined` unsets one
 * @param cwd the working directory of the run, else this process's
 */
export async function inProcess(run: CommandRun, environment: Environment = {}, cwd: string = process.cwd()): Promise<Ran> {
  const said: Said = { stdout: [], stderr: [] };
  const restore = [capture(said), overlaid(environment), exitCodeKept(), exitThrown(), directory(cwd)];
  try {
    const status = await statusOf(run);
    return { status, stdout: said.stdout.join(""), stderr: said.stderr.join("") };
  } finally {
    for (const undo of restore) undo();
  }
}

/**
 * `run` as the program at `entry` would be given it: `process.argv` names `entry` and `commandArguments` while it runs, so a command that reads them, or `refuseUnknownFlags`, sees what a start would.
 * @param entry the program's URL
 * @param commandArguments the words after it
 * @param run the command's entry, handed the same `commandArguments`
 */
export function asProgram(entry: URL, commandArguments: string[], run: ProgramRun): ProgramStart {
  return async () => {
    const before = process.argv;
    process.argv = [process.execPath, fileURLToPath(entry), ...commandArguments];
    return putBack(before, () => run(commandArguments));
  };
}

async function putBack(argv: string[], run: CommandRun): Promise<unknown> {
  try {
    return await run();
  } finally {
    process.argv = argv;
  }
}

/**
 * `run`, with an error nobody catches ending it as node ends a program: printed, and exit 1.
 * @param run the command's entry
 */
export function crashingAsNode(run: CommandRun): CrashingRun {
  return async () => {
    try {
      await run();
    } catch (error) {
      printCrash(error);
    }
  };
}

function printCrash(error: unknown): void {
  if (error instanceof Exited) throw error;
  console.error(error);
  process.exitCode = 1;
}

/** What `process.exit` throws while a command runs here, carrying the code the process would have ended with. */
class Exited {
  readonly code: number;
  constructor(code: number) {
    this.code = code;
  }
}

/** The exit code of `run`: the one it ended the process with, the number it returned, or `process.exitCode`. */
async function statusOf(run: CommandRun): Promise<number> {
  try {
    const returned = await run();
    return typeof returned === "number" ? returned : Number(process.exitCode ?? 0);
  } catch (error) {
    if (error instanceof Exited) return error.code;
    throw error;
  }
}

/** Makes `process.exit` throw {@link Exited} and not end this process; returns what puts it back. */
function exitThrown(): Undo {
  const before = process.exit;
  process.exit = ((code?: number) => {
    throw new Exited(Number(code ?? process.exitCode ?? 0));
  }) as typeof process.exit;
  return () => void (process.exit = before);
}

/** Moves to `cwd`, and returns what moves back. */
function directory(cwd: string): Undo {
  const before = process.cwd();
  process.chdir(cwd);
  return () => process.chdir(before);
}

/** The two bytes node's V8 serializer begins with, taken from this node so that a new serializer version is followed. */
const SERIALIZER_HEADER = serialize(undefined).subarray(0, 2);

/** The bytes before a report frame's body: the header, then the body's length in four bytes, big-endian. */
const FRAME_BODY_START = SERIALIZER_HEADER.length + 4;

/** Sends both streams, and `console`'s writers, into `said`, but lets the test runner's frames through to stdout; returns what puts them back. */
function capture(said: Said): Undo {
  const { log, error, warn } = console;
  const out = process.stdout.write;
  const stderrWrite = process.stderr.write;
  const into = (stream: keyof Said) => (chunk: unknown) => (said[stream].push(String(chunk)), true);
  const line = (stream: keyof Said) => (...words: unknown[]) => void said[stream].push(`${format(...words)}\n`);
  Object.assign(console, { log: line("stdout"), error: line("stderr"), warn: line("stderr") });
  const keptAsOutput = into("stdout");
  process.stdout.write = ((...words: Parameters<typeof out>) => (isRunnerFrame(words[0]) ? out.apply(process.stdout, words) : keptAsOutput(words[0]))) as typeof out;
  process.stderr.write = into("stderr") as typeof process.stderr.write;
  return () => (Object.assign(console, { log, error, warn }), (process.stdout.write = out), void (process.stderr.write = stderrWrite));
}

/**
 * Whether `chunk` is a frame `node --test` reports a result in: under process isolation a test file's process writes them to its own stdout, so one can arrive while a command runs here.
 * @param chunk what was handed to `process.stdout.write`
 */
function isRunnerFrame(chunk: unknown): boolean {
  if (!(chunk instanceof Uint8Array)) return false;
  const bytes = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  if (bytes.length < FRAME_BODY_START || !bytes.subarray(0, SERIALIZER_HEADER.length).equals(SERIALIZER_HEADER)) return false;
  return bytes.readUInt32BE(SERIALIZER_HEADER.length) === bytes.length - FRAME_BODY_START;
}

/**
 * Sets each variable of `environment`, and returns what puts the old values back.
 * @param environment the variables to set, where `undefined` unsets one
 */
function overlaid(environment: Environment): Undo {
  const before = Object.fromEntries(Object.keys(environment).map((name) => [name, process.env[name]]));
  setAll(environment);
  return () => setAll(before);
}

function setAll(environment: Environment): void {
  for (const [name, value] of Object.entries(environment)) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
}

/** Clears the exit code for the run, and returns what puts the old one back. */
function exitCodeKept(): Undo {
  const before = process.exitCode;
  process.exitCode = undefined;
  return () => void (process.exitCode = before);
}
