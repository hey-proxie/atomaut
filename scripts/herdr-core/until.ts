/** Wait for a state, never for a time. */
import { setTimeout as sleep } from "node:timers/promises";

import type { Reader } from "./index.types.ts";

const PAUSE = 50;

/** Ask `read` until it gives something truthy; after `milliseconds` without, fail saying `what` was waited for. */
export async function until<Found>(what: string, read: Reader<Found>, milliseconds = 15_000): Promise<NonNullable<Found>> {
  const deadline = Date.now() + milliseconds;
  let found = await read();
  while (!found) found = await nextAsk(what, read, deadline);
  return found;
}

async function nextAsk<Found>(what: string, read: Reader<Found>, deadline: number): Promise<Found> {
  if (Date.now() > deadline) throw new Error(`gave up waiting for ${what}`);
  await sleep(PAUSE);
  return read();
}
