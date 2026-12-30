/**
 * Test support: a board process with saves waiting, stopped by a signal (HEY-490). It runs the board's own signal handling over an instance that serves nothing.
 *
 * Arguments: the folder to write in, and when the stop comes: `stopping` asks a running instance to stop, `starting` while its jobserver is still starting.
 */
import { join } from "node:path";

import { startBackgroundWrites, writeKept } from "../../lib/state-files/kept-writes.ts";
import type { Instance } from "./instance.types.ts";
import { startStoppable } from "./serving/stop-signals.ts";

const [directory, moment] = process.argv.slice(2) as [string, "starting" | "stopping"];
const save = (name: string): void => void writeKept(join(directory, name), `${name} saved`);
const stop = (): void => void process.kill(process.pid, "SIGTERM");

async function start(): Promise<void> {
  if (moment !== "starting") return;
  save("starting.json");
  stop();
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

async function close(): Promise<void> {
  save("closing.json");
}

startBackgroundWrites(() => undefined);
process.once("exit", () => save("exiting.json"));
const board = { pool: {}, store: { get: () => ({ entries: [] }) } };
const live = { thread: null, stopHints: () => undefined, isStopping: false };
await startStoppable({ board, live, jobserver: { start, close } } as unknown as Instance);
save("running.json");
stop();
setTimeout(() => process.exit(1), 10_000);
