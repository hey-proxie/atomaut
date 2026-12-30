// @ts-check
/** A wait on a ticket, read from the tracker: its state, or a pull request it links. */
import type { Reading,TicketWait } from "../index.types.ts";
import { endingPull,mergedPullsOf } from "../ticket-pulls.ts";
import type { WaitSeams } from "../wait-read.types.ts";
import { MS_PER_SECOND,READ_TIMEOUT_MS } from "./fleet-client.ts";
import { whyOf } from "./read-values.ts";
import type { PullTicketWait, TicketRead } from "./ticket-state.types.ts";

/**
 * The state of a ticket, read once from the tracker, and, for a wait on a pull request, the pull requests it links. A duplicate will never finish, as a canceled ticket will not: the wait on it fails, and the card says which it was.
 * What had merged at the first read is kept through every later one, an unreadable one too: it does not count for the wait (HEY-557). Never throws.
 * @param wait the ticket item
 * @param seams the tracker's answer and how long it may take
 * @param earlier the reading of the item from the check-in before
 */
export async function readTicket(wait: TicketWait, seams: WaitSeams, earlier?: Reading): Promise<Reading> {
  const mergedBefore = earlier !== undefined && "mergedBefore" in earlier ? earlier.mergedBefore : undefined;
  try {
    return await readTicketState(wait, seams, mergedBefore);
  } catch (error) {
    return { wait, status: "unreadable", why: whyOf(error), ...(mergedBefore !== undefined && { mergedBefore }) };
  }
}

/**
 * The reading of a ticket from the tracker's answers; the caller reads any failure.
 * @param wait the ticket item
 * @param seams the tracker's answers and how long each may take
 * @param mergedBefore what had merged at the first read of the wait, when it has been read
 */
async function readTicketState(wait: TicketWait, seams: WaitSeams, mergedBefore?: readonly string[]): Promise<Reading> {
  if (seams.source.stateTypes === undefined) throw new Error("the tracker cannot say where a ticket stands");
  const states = await askTracker(seams.source.stateTypes([wait.key]), wait, seams);
  const stateType = states.get(wait.key);
  if (stateType === undefined) throw new Error("the tracker did not know the ticket");
  const status = stateType === "completed" ? "finished" : (stateType === "canceled" || stateType === "duplicate" ? "failed" : "pending");
  if (status !== "pending" || wait.until === "done") return { wait, status, stateType };
  return pullReading({ ...wait, until: wait.until }, seams, { stateType, mergedBefore });
}

/**
 * The reading of a wait on a pull request of a ticket that is not over: finished once one ends it ({@link endingPull}).
 * @param wait the ticket item
 * @param seams the tracker's answers and how long each may take
 * @param read the ticket's state, and what had merged at the first read of the wait
 */
async function pullReading(wait: PullTicketWait, seams: WaitSeams, read: TicketRead): Promise<Reading> {
  const { stateType, mergedBefore } = read;
  if (seams.source.pullStates === undefined) throw new Error("the tracker cannot say which pull requests a ticket links");
  const linked = await askTracker(seams.source.pullStates([wait.key]), wait, seams);
  const pulls = linked.get(wait.key);
  if (pulls === undefined) throw new Error("the tracker did not say which pull requests the ticket links");
  const before = mergedBefore ?? mergedPullsOf(pulls);
  const pull = endingPull(wait.until, pulls, before);
  return { wait, status: pull === undefined ? "pending" : "finished", stateType, mergedBefore: before, ...(pull !== undefined && { endedBy: pull }) };
}

/** The tracker's `answer` about the ticket of a wait, by its `key`, cut after the time `seams` gives it. */
const askTracker = <T>(answer: Promise<T>, { key }: TicketWait, seams: WaitSeams): Promise<T> => within(answer, seams.readTimeoutMs ?? READ_TIMEOUT_MS, `the tracker did not answer about ${key}`);

/**
 * The promise's answer, or a rejection saying `what` once `ms` have passed. The timer is cleared either way.
 * @param promise the answer being waited for
 * @param ms how long to wait, in milliseconds
 * @param what what the rejection says it was
 */
async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} in ${ms / MS_PER_SECOND} s`)), ms); });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}
