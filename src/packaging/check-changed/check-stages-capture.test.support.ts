/**
 * Test support: what a run printed to stdout, caught in this process.
 */

import type { Captured, PendingRun, RestoreStdout } from "./check-stages-capture.test.support.types.ts";

/**
 * What `run` printed to stdout, and what it answered.
 * @param run what to run
 * @returns the output and the answer
 */
export async function capture<T>(run: PendingRun<T>): Promise<Captured<T>> {
  const written: string[] = [];
  const restore = divertStdout(written);
  try {
    return { answer: await run(), printed: written.join("") };
  } finally {
    restore();
  }
}

/**
 * Send what is printed to stdout, through `console.log` or directly, to `written`.
 * @param written where the text goes
 * @returns the function that puts stdout back
 */
function divertStdout(written: string[]): RestoreStdout {
  const [log, write] = [console.log, process.stdout.write.bind(process.stdout)];
  console.log = (...arguments_: unknown[]) => void written.push(`${arguments_.join(" ")}\n`);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    written.push(Buffer.from(chunk).toString());
    return true;
  }) as typeof process.stdout.write;
  return () => {
    Object.assign(process.stdout, { write });
    Object.assign(console, { log });
  };
}
