/**
 * The reads of the fleet's job service that every run's declared wait shares (HEY-401). Each client process opens its own connection to the control host, whose sshd drops new ones above its limit, so only
 * {@link FLEET_READ_SLOTS} run at once; a question already asked and not yet answered is not asked again; and a dropped connection is tried once more before the caller hears of it.
 */
import type { WaitSeams } from "./wait-read.ts";

/** How many client processes run at once, over all the runs of the board. */
export const FLEET_READ_SLOTS = 3;

/** How long a read whose connection was dropped waits before it runs again, so the retry does not land in the same burst. */
export const RETRY_PAUSE_MS = 1000;

/** What the client's error says when the control host dropped its connection. A timeout, a client that cannot start, a refused connection and an unknown job say none of these. */
const DROPPED_CONNECTION = /kex_exchange_identification|connection reset|connection closed|closed by remote host/i;

/** The two reads of the fleet's job service a wait is judged by. */
export type FleetReads = Required<Pick<WaitSeams, "fleetJobStatus" | "fleetLeases">>;

/** Runs `task` once fewer than the limit are running, in the order asked. */
type InSlot = (task: () => Promise<string>) => Promise<string>;

const pauseFor = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * `raw`'s reads behind the shared slots, the shared pending read and the single retry of a dropped connection. One is made for the whole board.
 * @param raw the reads that run the client
 * @param pause waits before a retry; a test gives one that does not sleep
 * @returns reads of the same shape as `raw`
 */
export function sharedFleetReads(raw: FleetReads, pause: (ms: number) => Promise<void> = pauseFor): FleetReads {
  const ask = askerOf(slotsOf(FLEET_READ_SLOTS), pause);
  return {
    fleetJobStatus: (id) => ask(`job ${id}`, () => raw.fleetJobStatus(id)),
    fleetLeases: () => ask("leases", () => raw.fleetLeases()),
  };
}

/**
 * Asks each question once while it is pending: a second caller is given the same answer, and a settled question is forgotten.
 * @param inSlot the limit the reads run under
 * @param pause waits before a retry
 */
function askerOf(inSlot: InSlot, pause: (ms: number) => Promise<void>): (question: string, read: () => Promise<string>) => Promise<string> {
  const pending = new Map<string, Promise<string>>();
  return (question, read) => {
    const held = pending.get(question);
    if (held !== undefined) return held;
    const asked = inSlot(() => retriedOnce(read, pause)).finally(() => pending.delete(question));
    pending.set(question, asked);
    return asked;
  };
}

/**
 * A limit on how many tasks run at once.
 * @param count how many may run at once
 */
function slotsOf(count: number): InSlot {
  const slots = semaphoreOf(count);
  return async (task) => {
    await slots.take();
    return await task().finally(slots.handOn);
  };
}

/**
 * `count` slots. One handed on goes to whoever has waited longest.
 * @param count how many may be taken at once
 */
function semaphoreOf(count: number): Readonly<{ take: () => Promise<void>; handOn: () => void }> {
  let taken = 0;
  const waiting: (() => void)[] = [];
  const release = (): void => { taken -= 1; };
  return {
    take: () => (taken < count ? Promise.resolve(void (taken += 1)) : new Promise((resolve) => { waiting.push(resolve); })),
    handOn: () => (waiting.shift() ?? release)(),
  };
}

/**
 * What `read` answers, run a second time when the first lost its connection. The second failure is the caller's.
 * @param read one run of the client
 * @param pause waits before the retry
 */
async function retriedOnce(read: () => Promise<string>, pause: (ms: number) => Promise<void>): Promise<string> {
  try {
    return await read();
  } catch (error) {
    return await retried(error, read, pause);
  }
}

/**
 * The second run of a read that lost its connection; any other failure is thrown on.
 * @param error what the first run threw
 * @param read one run of the client
 * @param pause waits before the retry
 */
async function retried(error: unknown, read: () => Promise<string>, pause: (ms: number) => Promise<void>): Promise<string> {
  if (!DROPPED_CONNECTION.test(String((error as Error)?.message ?? error))) throw error;
  await pause(RETRY_PAUSE_MS);
  return await read();
}
