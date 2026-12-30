/**
 * Nothing here throws. One call per unfinished item, and a second for a run's artifact: an item already read as finished or failed is not read again.
 */
import type { FileWait, Reading, SessionWait,TicketWait, Wait } from "./index.types.ts";
import type { WaitSeams } from "./wait-read.types.ts";
import { readCiRun } from "./wait-read/ci-run.ts";
import { readFleetJob } from "./wait-read/fleet-job.ts";
import { readLeases } from "./wait-read/fleet-leases.ts";
import { readPullRequest } from "./wait-read/pull-request.ts";
import { unreadable, whyOf } from "./wait-read/read-values.ts";
import { readTicket } from "./wait-read/ticket-state.ts";
import { waitKey } from "./wait-types.ts";

/**
 * Every item, in the order declared: one read for each that has not finished, and the earlier reading kept for each that has. A failed item is kept too, since the wait it fails is over. The items are read together, so a slow one does not
 * hold the others, and none throws.
 * @param waits the items, in the order declared
 * @param earlier the readings kept from an earlier check-in, keyed by the item's key
 * @param seams the seams the reads are given
 */
export function readWaits(waits: readonly Wait[], earlier: ReadonlyMap<string, Reading>, seams: WaitSeams): Promise<Reading[]> {
  return Promise.all(waits.map((wait) => {
    const kept = earlier.get(waitKey(wait));
    return kept !== undefined && shouldKeepReading(kept) ? Promise.resolve(kept) : readWait(wait, seams, kept);
  }));
}

/**
 * Whether an earlier reading is kept as it stands: its wait finished, or it failed and the wait it fails is over. A box reading never is: a free box may be taken before the other items end.
 * @param kept the earlier reading of the item
 * @returns whether the reading is kept
 */
function shouldKeepReading(kept: Reading): boolean {
  if ("rows" in kept) return false;
  return kept.status === "finished" || kept.status === "failed";
}

/**
 * One item, read once, with its `earlier` reading when it has one. Never throws: a host that answers in a shape the contract does not allow is an item that could not be read. A read that says nothing, throws or runs out of time is unreadable, never a verdict.
 * @param wait the item
 * @param seams the seams the read is given
 * @param earlier the reading of the item from the check-in before
 */
export async function readWait(wait: Wait, seams: WaitSeams, earlier?: Reading): Promise<Reading> {
  return wait.kind === "ticket" ? readTicket(wait, seams, earlier) : readOther(wait, seams);
}

/** An item `wait` that is not a ticket's, read once over `seams`: unreadable when the read throws. */
async function readOther(wait: Exclude<Wait, TicketWait>, seams: WaitSeams): Promise<Reading> {
  try {
    return await readByKind(wait, seams);
  } catch (error) {
    return unreadable(wait, whyOf(error));
  }
}

async function readByKind(wait: Exclude<Wait, TicketWait>, seams: WaitSeams): Promise<Reading> {
  switch (wait.kind) {
    case "fleetJob": { return await readFleetJob(wait, seams); }
    case "ciRun": { return await readCiRun(wait, seams); }
    case "pullRequest": { return await readPullRequest(wait, seams); }
    case "session": { return readSession(wait, seams); }
    case "file": { return readFile(wait, seams); }
    case "fleetLease": case "fleetFree": { return await readLeases(wait, seams); }
  }
}

/** `wait`'s file, which the run gave up, read from the queue in memory with `fileHolder`: unreadable where the board gave no way to ask. */
function readFile(wait: FileWait, { fileHolder }: WaitSeams): Reading {
  if (fileHolder === undefined) return unreadable(wait, "the board cannot say who holds it");
  const holder = fileHolder(wait.path);
  return { wait, status: holder === null ? "finished" : "pending", holder };
}

/**
 * An ask for the person's session: finished once the board holds the session's result, pending until then. It is never failed (nobody can fail an ask) and never late on its own: the worker's `until` bounds it.
 * @param wait the session item
 * @param seams the board's answers to asks
 */
function readSession(wait: SessionWait, seams: WaitSeams): Reading {
  try {
    return seams.sessionResult === undefined ? unreadable(wait, "the board keeps no answers from the person's session here") : sessionReading(wait, seams.sessionResult(wait.ask));
  } catch (error) {
    return unreadable(wait, whyOf(error));
  }
}

function sessionReading(wait: SessionWait, result: string | null): Reading {
  return { wait, status: result === null ? "pending" : "finished", result };
}
