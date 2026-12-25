/**
 * Test support: what a stand-in says for a `node <script> <words>` that the code under test starts and waits for, by running the script's own synchronous entry here (`stand-in-programs.test.support.ts`).
 */
import type { Restore, ScriptEntry, Streams } from "./script-answered.test.support.types.ts";
import type { Said } from "./stand-in-programs.test.support.types.ts";

/** What `process.exit` throws while the script's entry runs here. */
class Exited {
  readonly code: number;
  constructor(code: number) {
    this.code = code;
  }
}

/**
 * Runs `main` as the program `node` would be given `words`: `process.argv` holds them and `process.exit` ends the run, not this process. What it writes is what the program said.
 * @param words the script and its arguments
 * @param main the script's entry, which must be synchronous
 */
export function scriptSays(words: string[], main: ScriptEntry): Said {
  const said = { stdout: "", stderr: "" };
  const restore = standAs(words, said);
  try {
    return { status: statusOf(main), ...said };
  } finally {
    restore();
  }
}

function statusOf(main: ScriptEntry): number {
  try {
    main();
    return 0;
  } catch (error) {
    if (error instanceof Exited) return error.code;
    throw error;
  }
}

function standAs(words: string[], said: Streams): Restore {
  const { argv, exit } = process;
  process.argv = [process.execPath, ...words];
  process.exit = ((code = 0) => {
    throw new Exited(Number(code));
  }) as typeof process.exit;
  const restoreStreams = capture(said);
  return () => {
    Object.assign(process, { argv, exit });
    restoreStreams();
  };
}

/** Sends both streams and `console`'s writers into `said`; returns what puts them back. */
function capture(said: Streams): Restore {
  const writers = { out: process.stdout.write, err: process.stderr.write, log: console.log, error: console.error };
  const into = (stream: keyof Streams) => (chunk: unknown) => (Object.assign(said, { [stream]: said[stream] + String(chunk) }), true);
  process.stdout.write = into("stdout") as typeof process.stdout.write;
  process.stderr.write = into("stderr") as typeof process.stderr.write;
  Object.assign(console, { log: (line: unknown) => void into("stdout")(`${String(line)}\n`), error: (line: unknown) => void into("stderr")(`${String(line)}\n`) });
  return () => {
    Object.assign(process.stdout, { write: writers.out });
    Object.assign(process.stderr, { write: writers.err });
    Object.assign(console, { log: writers.log, error: writers.error });
  };
}
