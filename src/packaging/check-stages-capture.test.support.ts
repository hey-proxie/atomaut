/**
 * Test support: what a run printed to stdout, caught in this process.
 */

/**
 * What `run` printed to stdout, and what it answered.
 * @param run what to run
 * @returns the output and the answer
 */
export async function capture<T>(run: () => Promise<T>): Promise<{ printed: string; answer: T }> {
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
function divertStdout(written: string[]): () => void {
  const [log, write] = [console.log, process.stdout.write.bind(process.stdout)];
  console.log = (...args: unknown[]) => void written.push(`${args.join(" ")}\n`);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    written.push(Buffer.from(chunk).toString());
    return true;
  }) as typeof process.stdout.write;
  return () => {
    Object.assign(process.stdout, { write });
    Object.assign(console, { log });
  };
}
