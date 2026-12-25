/** Test support: run a command's own entry function in this process and read what a program would have shown, its two streams and its exit code, so that no program is started. */
import { fileURLToPath } from "node:url";
import { format } from "node:util";

/** What the command showed: its exit code, and what it wrote to each stream. */
export type Ran = { status: number; stdout: string; stderr: string };

type Said = { stdout: string[]; stderr: string[] };
type Environment = Readonly<Record<string, string | undefined>>;

/**
 * Runs `run` with `env` laid over this process's environment, and puts the environment, the streams and the exit code back afterwards.
 * @param run the command's entry; a number it returns is its exit code, else `process.exitCode` is
 * @param env variables to set for the run, where `undefined` unsets one
 * @param cwd the working directory of the run, else this process's
 */
export async function inProcess(run: () => unknown, env: Environment = {}, cwd: string = process.cwd()): Promise<Ran> {
  const said: Said = { stdout: [], stderr: [] };
  const restore = [capture(said), overlaid(env), exitCodeKept(), exitThrown(), directory(cwd)];
  try {
    const status = await statusOf(run);
    return { status, stdout: said.stdout.join(""), stderr: said.stderr.join("") };
  } finally {
    restore.forEach((undo) => undo());
  }
}

/**
 * `run` as the program at `entry` would be given it: `process.argv` names `entry` and `args` while it runs, so a command that reads them, or `refuseUnknownFlags`, sees what a start would.
 * @param entry the program's URL
 * @param args the words after it
 * @param run the command's entry, handed the same `args`
 */
export function asProgram(entry: URL, args: string[], run: (args: string[]) => unknown): () => Promise<unknown> {
  return async () => {
    const before = process.argv;
    process.argv = [process.execPath, fileURLToPath(entry), ...args];
    return putBack(before, () => run(args));
  };
}

async function putBack(argv: string[], run: () => unknown): Promise<unknown> {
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
export function crashingAsNode(run: () => unknown): () => Promise<void> {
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
async function statusOf(run: () => unknown): Promise<number> {
  try {
    const returned = await run();
    return typeof returned === "number" ? returned : Number(process.exitCode ?? 0);
  } catch (error) {
    if (error instanceof Exited) return error.code;
    throw error;
  }
}

/** Makes `process.exit` throw {@link Exited} and not end this process; returns what puts it back. */
function exitThrown(): () => void {
  const before = process.exit;
  process.exit = ((code?: number) => {
    throw new Exited(Number(code ?? process.exitCode ?? 0));
  }) as typeof process.exit;
  return () => void (process.exit = before);
}

/** Moves to `cwd`, and returns what moves back. */
function directory(cwd: string): () => void {
  const before = process.cwd();
  process.chdir(cwd);
  return () => process.chdir(before);
}

/** Sends both streams, and `console`'s writers, into `said`; returns what puts them back. */
function capture(said: Said): () => void {
  const { log, error, warn } = console;
  const out = process.stdout.write;
  const err = process.stderr.write;
  const into = (stream: keyof Said) => (chunk: unknown) => (said[stream].push(String(chunk)), true);
  const line = (stream: keyof Said) => (...words: unknown[]) => void said[stream].push(`${format(...words)}\n`);
  Object.assign(console, { log: line("stdout"), error: line("stderr"), warn: line("stderr") });
  process.stdout.write = into("stdout") as typeof process.stdout.write;
  process.stderr.write = into("stderr") as typeof process.stderr.write;
  return () => (Object.assign(console, { log, error, warn }), (process.stdout.write = out), void (process.stderr.write = err));
}

/** Sets each variable of `env`, and returns what puts the old values back. */
function overlaid(env: Environment): () => void {
  const before = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
  setAll(env);
  return () => setAll(before);
}

function setAll(env: Environment): void {
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

/** Clears the exit code for the run, and returns what puts the old one back. */
function exitCodeKept(): () => void {
  const before = process.exitCode;
  process.exitCode = undefined;
  return () => void (process.exitCode = before);
}
