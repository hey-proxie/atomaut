// @ts-check
import type { ErrorRun, RestoreCapture, StdoutCapture, StdoutRun } from "./output-capture.types.ts";
/**
 * What a command writes, captured for a test of the minter: stdout and `console.error`, each put back when the command settles.
 */

/** What `run` answers and what it wrote to stdout, which is put back as it was when `run` settles. */
export async function stdoutDuring(run: StdoutRun): Promise<StdoutCapture> {
  const written: string[] = [];
  const restore = captureStdout(written);
  try {
    return { code: await run(), written };
  } finally {
    restore();
  }
}

/** Sends stdout to `into`, and answers what puts it back. */
function captureStdout(into: string[]): RestoreCapture {
  const write = process.stdout.write;
  process.stdout.write = ((chunk: string) => { into.push(chunk); return true; }) as typeof process.stdout.write;
  return () => { process.stdout.write = write; };
}

/** The lines `run` wrote to `console.error`, which is put back as it was when `run` settles. */
export async function errorsDuring(run: ErrorRun): Promise<string[]> {
  const errors: string[] = [];
  const restore = captureConsoleError(errors);
  try {
    await run();
    return errors;
  } finally {
    restore();
  }
}

/** Sends `console.error` to `into`, and answers what puts it back. */
function captureConsoleError(into: string[]): RestoreCapture {
  const error = console.error;
  console.error = (line: string) => { into.push(line); };
  return () => { console.error = error; };
}
