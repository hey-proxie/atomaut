/** Whether the door on a socket answers its probe. */
import { get } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { PROBE_PATH } from "../probe-path.ts";

const ATTEMPT_MS = 1000;
const BETWEEN_MS = 200;

const isAnswering = (socketPath: string): Promise<boolean> => new Promise((resolve) => {
  const request = get({ socketPath, path: PROBE_PATH, timeout: ATTEMPT_MS }, (response) => {
    response.resume();
    resolve(response.statusCode === 200);
  });
  request.on("timeout", () => request.destroy(new Error("timed out")));
  request.on("error", () => resolve(false));
});

/** Waits until the door on `socketPath` answers, and THROWS when it does not within `withinMs`. */
export async function awaitDoor(socketPath: string, withinMs = 10_000): Promise<void> {
  const deadline = Date.now() + withinMs;
  while (!await isAnswering(socketPath)) {
    if (Date.now() >= deadline) throw new Error(`the read door did not answer on ${socketPath} within ${withinMs / 1000} s`);
    await sleep(BETWEEN_MS);
  }
}
