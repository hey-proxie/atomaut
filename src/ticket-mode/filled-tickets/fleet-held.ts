// @ts-check
/**
 * The fleet's leases as the start of a filled ticket reads them (HEY-523). The read runs beside the pass, which never awaits it, at most once a minute, and only while a filled ticket would otherwise start. An answer
 * that is old says nothing of now, so it counts as none: after a quiet hour the next ticket waits for a fresh one.
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { underWayStillReported } from "../pool/work-under-way.ts";
import { leasesOf } from "../wait-on/wait-read.ts";
import type { CausedError, FleetHeld, FleetRead } from "./give-way.types.ts";

/** How long passes between two reads. */
export const FLEET_READ_EVERY_MS = 60_000;

/** How old an answer may be and still hold, or free, a start. */
const FLEET_STALE_MS = 2 * FLEET_READ_EVERY_MS;

const NOT_READ_YET = "the fleet's leases are not read yet";
const READ_FAILED = "the fleet's leases could not be read, and are read again in a minute";

/** A pool that has read nothing. */
export const newFleetRead = (): FleetRead => ({ askedAt: -Infinity, reading: false, answer: null });

/**
 * The fleet's leases as the pool `context` last read them, asking again when a minute has passed.
 * @param context the pool
 */
export function fleetHeld(context: PoolContext): FleetHeld {
  const { fleet } = context.fit;
  const now = context.now();
  if (!fleet.reading && now - fleet.askedAt >= FLEET_READ_EVERY_MS) void underWayStillReported(context, "the read of the fleet's leases", readFleet(context));
  const { answer } = fleet;
  return answer === null || now - answer.at >= FLEET_STALE_MS ? { unread: NOT_READ_YET } : answer.held;
}

/** Ask for the fleet's leases and keep the answer in the pool `context`. Never rejects. */
async function readFleet(context: PoolContext): Promise<void> {
  const { fleet } = context.fit;
  fleet.reading = true;
  fleet.askedAt = context.now();
  const held = await heldNow(context);
  fleet.answer = { held, at: context.now() };
  fleet.reading = false;
}

/** What the fleet's client says now to the pool `context`. A host with no client has no leases. */
async function heldNow(context: PoolContext): Promise<FleetHeld> {
  try {
    const leases = leasesOf(await context.fleetReads.fleetLeases());
    return leases === null ? failed("the list is not one the board can read") : { leases };
  } catch (error) {
    if ((error as CausedError).cause?.code === "ENOENT") return { leases: [] };
    return failed(messageOf(error));
  }
}

function failed(why: string): FleetHeld {
  log(`filled tickets: ${READ_FAILED}: ${why}`);
  return { unread: READ_FAILED };
}
