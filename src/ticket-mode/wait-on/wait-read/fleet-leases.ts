// @ts-check
/** A wait on fleet leases, read from the lease list (HEY-248). */
import { boxReading } from "../box-wait.ts";
import type { FleetFreeWait, FleetLeaseWait, HeldLease,Reading } from "../index.types.ts";
import type { ListingRead,WaitSeams } from "../wait-read.types.ts";
import type { LeaseFacts } from "./fleet-leases.types.ts";
import { isObject,parsedStatus, unreadable, whyOf } from "./read-values.ts";

/** The lease kinds a free fleet may hold alongside a capture: a `read` lease is shared. A kind the board does not know is not listed, so it counts as held. */
const SHARED_KINDS: ReadonlySet<string> = new Set(["read"]);

/**
 * A lease wait, read once from `lease list --json`: finished when no lease it names is held (HEY-248). A listing that cannot be trusted is unreadable, never "ended".
 * @param wait the lease or free-fleet item
 * @param seams the seams a test answers; only `fleetLeases` is read
 * @returns the reading
 */
export async function readLeases(wait: FleetLeaseWait | FleetFreeWait, seams: WaitSeams): Promise<Reading> {
  if (seams.fleetLeases === undefined) return unreadable(wait, "the board has no client to list fleet leases here");
  const text = await listingOf(seams.fleetLeases);
  if (Error.isError(text)) return unreadable(wait, whyOf(text));
  if (wait.kind === "fleetFree" && wait.boxes !== undefined) return boxReading({ ...wait, boxes: wait.boxes }, parsedStatus(text), seams.ownKeys ?? []);
  const leases = leasesOf(text);
  if (leases === null) return unreadable(wait, "the lease list is not JSON with a list of leases that each name a holder, a kind and a label");
  const held = leases.filter((lease) => isHoldingWait(wait, lease));
  return { wait, status: held.length === 0 ? "finished" : "pending", held };
}

/**
 * The text `lease list --json` printed, or the error that stopped it. Never throws.
 * @param list the seam that runs the client
 * @returns the listing text, or the error
 */
async function listingOf(list: ListingRead): Promise<string | Error> {
  try {
    return await list();
  } catch (error) {
    return Error.isError(error) ? error : new Error(String(error));
  }
}

/**
 * Whether a lease holds a lease wait: it has the exact holder or label, or, for a free fleet, it is not shared.
 * @param wait the lease or free-fleet item
 * @param lease one lease of the listing
 * @returns whether the lease keeps the wait pending
 */
function isHoldingWait(wait: FleetLeaseWait | FleetFreeWait, lease: HeldLease): boolean {
  return wait.kind === "fleetLease" ? lease.holder === wait.name || lease.label === wait.name : !SHARED_KINDS.has(lease.kind);
}

/**
 * The leases a listing holds, or null when it is not a listing with a `leases` list whose every lease has a string `holder`, `kind` and `label`. Fields it does not know, and the queue, are ignored.
 * @param text what the client printed, possibly after a banner
 * @returns the leases, or null
 */
function leasesOf(text: string): readonly HeldLease[] | null {
  const answer = parsedStatus(text);
  if (!isObject(answer) || !Array.isArray(answer.leases)) return null;
  const entries: unknown[] = answer.leases;
  return entries.every(isReadableLease) ? entries.map((lease) => ({ holder: lease.holder, kind: lease.kind, label: lease.label, boxes: boxCount(lease.boxes) })) : null;
}

/**
 * Whether a parsed lease names a string holder, kind and label.
 * @param lease one entry of the listing's `leases`
 * @returns whether it is a lease the board can read
 */
function isReadableLease(lease: unknown): lease is Record<string, unknown> & LeaseFacts {
  return isObject(lease) && [lease.holder, lease.kind, lease.label].every((field) => typeof field === "string");
}

/**
 * How many boxes a lease holds: the length of a list of boxes, or a count.
 * @param boxes the listing's `boxes` of one lease
 * @returns the count, or null when the listing says neither
 */
function boxCount(boxes: unknown): number | null {
  if (Array.isArray(boxes)) return boxes.length;
  return typeof boxes === "number" && Number.isSafeInteger(boxes) && boxes >= 0 ? boxes : null;
}
