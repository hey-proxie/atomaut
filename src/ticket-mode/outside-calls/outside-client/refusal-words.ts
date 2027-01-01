/**
 * The words for what a service answered a call, and for a spent allowance (HEY-692). The pages' bundle holds this module, so it imports no `node:` module.
 * @module
 */
import type { CallPool, CallRefusal, PoolHold } from "../outside-client.types.ts";

/** How an allowance is named where a person reads it. */
export const POOL_NAMES: Readonly<Record<CallPool, string>> = { graphql: "GraphQL", rest: "REST", search: "search" };

export const iso = (at: number): string => new Date(at).toISOString();

/** The kind of the call that was `last` to fail and what it was answered, as a clause, or nothing when nobody told. PURE. */
export const lastSaid = (last: CallRefusal | undefined): string => (last === undefined ? "" : `the last a ${last.kind} (${said(last, "")})`);

/** What the service answered: the `status`, the `message` and the `reset`, each part it did not give said as not given; a reset is named where one was given, else `noReset` stands. PURE. */
function said({ status, message, reset }: CallRefusal, noReset: string): string {
  const answered = status === null ? "no HTTP status" : `HTTP ${status}`;
  return `${answered}, "${message}"${reset === null ? noReset : `, reset ${iso(reset)}`}`;
}

/** The limited call of a hold and what it was answered, which its `refusal` holds. PURE. */
export const limitSaid = ({ refusal }: PoolHold): string => `${refusal.kind} was refused (${said(refusal, ", no reset time given")})`;

/** What is said of an hourly allowance with nothing left, held `until` then. PURE. */
export const usedUp = ({ until }: PoolHold): string => `GitHub's hourly allowance is used up until ${iso(until)}`;

/** How both refusals of the held allowance of `hold` begin, for the service `name`: one with nothing left says so, any other limit is only said to be reached. PURE. */
export function limitFor(name: string, hold: PoolHold): string {
  const pool = POOL_NAMES[hold.refusal.pool];
  return `${name} is unavailable: ${hold.isUsedUp ? `${usedUp(hold)} (the ${pool} one)` : `its ${pool} limit is reached`}`;
}
