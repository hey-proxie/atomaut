/** Test support: run a command's own entry function in this process and read what a program would have shown, its two streams and its exit code, so that no program is started. */

/** What the command showed: its exit code, and what it wrote to each stream. */
export type Ran = { status: number; stdout: string; stderr: string };

type Said = { stdout: string[]; stderr: string[] };
type Env = Readonly<Record<string, string | undefined>>;

/**
 * Runs `run` with `env` laid over this process's environment, and puts the environment, the streams and the exit code back afterwards.
 * @param run the command's entry; a number it returns is its exit code, else `process.exitCode` is
 * @param env variables to set for the run, where `undefined` unsets one
 */
export async function inProcess(run: () => unknown, env: Env = {}): Promise<Ran> {
  const said: Said = { stdout: [], stderr: [] };
  const restore = [capture(said), overlaid(env), exitCodeKept()];
  try {
    const returned = await run();
    return { status: typeof returned === "number" ? returned : Number(process.exitCode ?? 0), stdout: said.stdout.join(""), stderr: said.stderr.join("") };
  } finally {
    restore.forEach((undo) => undo());
  }
}

/** Sends both streams, and `console`'s writers, into `said`; returns what puts them back. */
function capture(said: Said): () => void {
  const { log, error, warn } = console;
  const out = process.stdout.write;
  const err = process.stderr.write;
  const into = (stream: keyof Said, end: string) => (...words: unknown[]) => (said[stream].push(`${words[0]}${end}`), true);
  Object.assign(console, { log: into("stdout", "\n"), error: into("stderr", "\n"), warn: into("stderr", "\n") });
  process.stdout.write = into("stdout", "") as typeof process.stdout.write;
  process.stderr.write = into("stderr", "") as typeof process.stderr.write;
  return () => (Object.assign(console, { log, error, warn }), (process.stdout.write = out), void (process.stderr.write = err));
}

/** Sets each variable of `env`, and returns what puts the old values back. */
function overlaid(env: Env): () => void {
  const before = Object.fromEntries(Object.keys(env).map((name) => [name, process.env[name]]));
  setAll(env);
  return () => setAll(before);
}

function setAll(env: Env): void {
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
