/**
 * Herdr's roster in the session this host's seats live in.
 */

import { readAgents } from "../../agents/herdr-agents.ts";
import { factOf } from "../../lib/unreadable.ts";
import type { Unreadable } from "../../lib/unreadable.types.ts";
import { homeSeatSession,SeatSessionRefusalError } from "../../seat/seat-session.ts";
import type { AgentRoster } from "../converse.types.ts";
import { describeError } from "../ledger/ledger.ts";

/**
 * Herdr's roster in the session this host's seats live in. A host whose session cannot be told (HEY-103) is a roster herdr did not give, said on stderr: the queue then holds the
 * message, and `promptOrQueue` refuses to type into it, so the next recipient is tried as for any refusal.
 */
export function homeRoster(): AgentRoster {
  try {
    return factOf(readAgents({ session: homeSeatSession() }), "herdr did not list the seats of its session");
  } catch (error) {
    return unknownRoster(error);
  }
}

/** The roster of a host whose session cannot be told (`error`): not read, and said on stderr. Any other `error` was not expected, and is thrown on. */
function unknownRoster(error: unknown): Unreadable {
  if (!(error instanceof SeatSessionRefusalError)) throw error;
  const why = describeError(error);
  process.stderr.write(`${why}\n`);
  return { unreadable: why };
}
