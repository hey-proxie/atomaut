import { readAgents } from "../../agents/herdr-agents.ts";
import { isUnreadable } from "../../lib/unreadable.ts";
import type { Unreadable } from "../../lib/unreadable.types.ts";
import { persistentRoles } from "../../project/project-roles.ts";
import type { Finding } from "../host-drift-findings-and-notes/index.types.ts";
import type { SeatDependencies, SeatReading } from "./persistent-seat-notes.types.ts";

/**
 * What could not be read, named: an unknown is a note and never a clean reading.
 * @param dependencies the roster and herdr reads, each read when not given
 * @returns the findings
 */
export function persistentSeatNotes(dependencies: SeatDependencies = {}): Finding[] {
  const { seats, agents } = readSeats(dependencies);
  const unread = [...(isUnreadable(seats) ? [seats.unreadable] : []), ...(agents === null ? ["herdr's workspace listing"] : [])];
  return unread.length === 0 ? [] : [{ unit: "persistent seats", problem: "UNKNOWN",
    detail: `${unread.join(" and ")} could not be read, so whether every persistent seat is running is unknown rather than yes.` }];
}

/**
 * A roster entry is not a process, so each seat the roster names is also read from herdr. A roster or herdr that could not be asked is `null`, never `[]`,
 * so it reads as unknown and never as every seat present.
 * @param deps the roster and herdr reads, each read when not given
 * @param deps.seats the seats the roster names, or the failure when it could not be read
 * @param deps.agents herdr's agent listing, or `null` when herdr could not be asked
 */
export function readSeats({ seats, agents }: SeatDependencies = {}): SeatReading {
  return { seats: seats === undefined ? rosterSeats() : seats, agents: agents === undefined ? readAgents() : agents };
}

/** The seats the roster names, or the failure when the roster could not be read. */
function rosterSeats(): string[] | Unreadable {
  try {
    return persistentRoles();
  } catch {
    return { unreadable: "the roster (sessions.json)" };
  }
}
