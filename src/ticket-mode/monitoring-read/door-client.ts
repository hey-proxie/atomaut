/**
 * A board's read through the read door at the other end of its metrics address (HEY-592): a probe first, so that a host that is down is told from a long query on one that is up, then the read. Asynchronous
 * `fetch` only, and an answer is capped before it is parsed, so that the board thread is not held.
 * @module
 */
import type { ReadText } from "../../monitoring/read-door/door.types.ts";
import { PROBE_PATH } from "../../monitoring/read-door/probe-path.ts";
import { readUpTo } from "../../monitoring/read-door/store.ts";
import type { DoorAnswer, DoorKind } from "./door-client.types.ts";

const PROBE_MS = 2000;
const READ_MS = 12_000;
/** The door holds one answer to 256 KB of rows: far past that is not the door's. */
const ANSWER_BYTES = 1024 * 1024;

const STORE = "the monitoring store on the other host";
const DOWN = `${STORE} did not answer in ${PROBE_MS / 1000} s: the tunnel or that host is down`;
const NO_DOOR = `${STORE} has no read door: it runs a release from before this one, so run \`atomaut update\` there`;

/** Why the door gave no answer, in words that are the whole reason. */
export class DoorUnreadError extends Error {
  override name = "DoorUnreadError";
}

/** What the door at `address` answers the read `kind` with `parameters`. THROWS a {@link DoorUnreadError} when it answers none. */
export async function askDoor(address: string, kind: DoorKind, parameters: URLSearchParams): Promise<DoorAnswer> {
  await probed(address);
  return readAt(`${address}${PROBE_PATH}/${kind}?${parameters.toString()}`);
}

/** Asks the probe of the door at `address`. THROWS unless it answers in time. */
async function probed(address: string): Promise<void> {
  const response = await answered(`${address}${PROBE_PATH}`, PROBE_MS, DOWN);
  await response.body?.cancel();
  if (response.status === 404 || response.status === 405) throw new DoorUnreadError(NO_DOOR);
  if (!response.ok) throw new DoorUnreadError(`${STORE} answered ${response.status} to the probe`);
}

async function answered(url: string, withinMs: number, otherwise: string): Promise<Response> {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(withinMs) });
  } catch {
    throw new DoorUnreadError(otherwise);
  }
}

async function readAt(url: string): Promise<DoorAnswer> {
  const late = `${STORE} did not finish the read in ${READ_MS / 1000} s`;
  const response = await answered(url, READ_MS, late);
  return { status: response.status, body: await bodyOf(response, late) };
}

/** The JSON of `response`, read no further than the cap. THROWS with `late` when it does not come whole in time. */
async function bodyOf(response: Response, late: string): Promise<Record<string, unknown>> {
  const { text, isStopped } = await readWhole(response, late);
  if (isStopped) throw new DoorUnreadError(`${STORE} answered more than the read door does`);
  return parsed(text);
}

async function readWhole(response: Response, late: string): Promise<ReadText> {
  try {
    return await readUpTo(response, ANSWER_BYTES);
  } catch {
    throw new DoorUnreadError(late);
  }
}

function parsed(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new DoorUnreadError(`${STORE} answered something that is not the read door's`);
  }
}
