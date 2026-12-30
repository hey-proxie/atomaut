/** The last of what a command prints, kept in memory: a command that prints for ever fills no disk. */
import type { ChildProcess } from "node:child_process";
import type { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

import type { Kept, KeptOutput } from "../index/limited-run.types.ts";

const MOST_KEPT = 1024 * 1024;
/** How long the output of an ended command is waited for: a process that left its group may hold it open for ever. */
const DRAIN_MS = 1000;

/** Keep the last of what `child` prints on its `stdout` and `stderr`, where it has them, and answer it once asked, after the command ended. */
export function keptOutput({ stdout, stderr }: ChildProcess): KeptOutput {
  const streams = [stdout, stderr].filter((stream) => stream !== null);
  const kept = lastOf(streams);
  const closed = Promise.all(streams.map((stream) => new Promise((done) => stream.once("close", done))));
  return async () => {
    await within(closed, DRAIN_MS);
    for (const stream of streams) stream.destroy();
    return kept();
  };
}

/** The last of what `streams` give, as they give it. */
function lastOf(streams: readonly Readable[]): Kept {
  let kept = Buffer.alloc(0);
  const keep = (chunk: Buffer): void => {
    kept = Buffer.concat([kept, chunk]).subarray(-MOST_KEPT);
  };
  for (const stream of streams) stream.on("data", keep);
  return () => kept.toString("utf8");
}

async function within(settling: Promise<unknown>, ms: number): Promise<void> {
  const late = new AbortController();
  await Promise.race([settling, sleep(ms, null, { signal: late.signal })]);
  late.abort();
}
