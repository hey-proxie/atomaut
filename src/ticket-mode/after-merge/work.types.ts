import type { CheckRecord, CheckResult } from "./check-record.types.ts";

/** The work an After-merge check waits on before a verifier run can answer it: something to make, switch, capture or deploy, which a follow-up ticket does (HEY-470). */
export type CheckWork = Readonly<{
  /** The work in one line, as the plan or the verifier run names it: open checks with the same title share one ticket. */
  title: string;
  /** What a verifier run said has to be made or switched first. Absent on a check the plan sent to a ticket. */
  why?: string;
  from: "plan" | "verifier";
  /** The writer request the ticket was asked for by. */
  request?: string;
  /** The tickets that request filed, held here because a finished request can be dismissed. */
  tickets?: readonly string[];
  /** The ticket whose completion sent the check back to a verifier run: a check gets one round of work only. */
  doneBy?: string;
  /** Why the request for the work found nothing to file and named no ticket (HEY-555): the check went back to a verifier run with it, and gets no second round of work. */
  nothingToFile?: string;
}>;

/** What a check is sent to work with: the work's title, why the run could not read it yet, and the time. */
export type SendToWork = Readonly<{ title: string; why: string; now: number }>;

/** The state type the tracker gives each ticket key. */
export type TicketStates = ReadonlyMap<string, string>;

/** A check that carries the work it needs. */
export type WaitingCheck = CheckRecord & Readonly<{ work: CheckWork }>;

/** How the board closes a check whose work ended it. */
export type BoardClose = Readonly<{ result: CheckResult; evidence: string; now: number }>;

/** The tickets' states, and the time they are read at. */
export type SettledAt = Readonly<{ states: TicketStates; now: number }>;

/** A waiting check as a test writes it: the record's fields, and some of its work's. */
export type WaitingGiven = Omit<Partial<CheckRecord>, "work"> & { work?: Partial<CheckWork> };
