/**
 * Herdr's roster in the session this host's seats live in.
 */

import { readAgents } from "../../agents/herdr-agents.ts";
import { homeSeatSession,SeatSessionRefusal } from "../../seat/seat-session.ts";
import { describeError } from "../ledger/ledger.ts";

/**
 * Herdr's roster in the session this host's seats live in. A host whose session cannot be told (HEY-103) is a roster herdr did not give, said on stderr: the queue then holds the
 * message, and `promptOrQueue` refuses to type into it, so the next recipient is tried as for any refusal.
 */
export function homeRoster(): ReturnType<typeof readAgents> {
  try {
    return readAgents({ session: homeSeatSession() });
  } catch (error) {
    return unknownRoster(error);
  }
}

/** The roster of a host whose session cannot be told (`error`): none, said on stderr. Any other `error` was not expected, and is thrown on. */
function unknownRoster(error: unknown): null {
  if (!(error instanceof SeatSessionRefusal)) throw error;
  process.stderr.write(`${describeError(error)}\n`);
  return null;
}
