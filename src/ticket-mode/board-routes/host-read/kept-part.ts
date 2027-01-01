// @ts-check
/**
 * A part of the host read that runs a program or reads files (HEY-660). Callers that arrive together share one read, none waits for it longer than the bound, and one that stops waiting gets the last reading with its time.
 */
import { messageOf } from "../../../lib/attempt.ts";
import type { Bound, Done, Kept, KeptRead, LastReading, Read, Reading } from "./kept-part.types.ts";

/**
 * `read`, shared between callers and held to `bound`. A read that does not finish goes on, and its reading answers a later call.
 * @param read reads the part
 * @param bound the longest wait, and the clock
 */
export function keptPart<Value>(read: Read<Value>, bound: Bound): KeptRead<Value> {
  const shared = sharedRead(read, bound.now);
  return () => inTime(shared.next(), bound.boundMs, shared.last);
}

/** `read` with one call under way at a time, each reading dated by `now` and kept. */
function sharedRead<Value>(read: Read<Value>, now: Bound["now"]) {
  let last: Reading<Value> | null = null;
  let pending: Promise<Reading<Value>> | null = null;
  const keep = async (): Promise<Reading<Value>> => (last = { value: await read(), at: now() });
  const done = () => { pending = null; };
  return { next: () => (pending ??= thenDone(keep, done)), last: () => last };
}

/** What `work` gives, with `done` run once it has ended either way. */
async function thenDone<Value>(work: Read<Value>, done: Done): Promise<Value> {
  try {
    return await work();
  } finally {
    done();
  }
}

/** What `pending` read within `ms`, or else the `last` reading there is by then. */
async function inTime<Value>(pending: Promise<Reading<Value>>, ms: number, last: LastReading<Value>): Promise<Kept<Value>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), ms); });
  try {
    const reading = await Promise.race([pending, late]);
    return reading === null ? { reading: last(), isFresh: false } : { reading, isFresh: true };
  } catch (error) {
    return { reading: last(), isFresh: false, why: messageOf(error) };
  } finally {
    clearTimeout(timer);
  }
}
