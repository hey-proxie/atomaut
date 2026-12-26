import type { CodeHostPort, TicketPort } from "../ticket-port/port.types.ts";
import type { LabelledRead } from "../ticket-port/rows-by-label.ts";

/** A holder a chairman row was offered OVER (#4524): a claimed row, or a pull request. */
export type Yielding = { row: number; holders: { kind: "row" | "pr"; number: number; }[]; };

/** What `settleUnarmedPrs` is given for one repository: the code host's arm (ADR 0046 decision 3) and the ticket port's one write, the record on the pull request. */
export type ArmingPort = Pick<CodeHostPort, "armMerge"> & Pick<TicketPort, "postDecision">;

/** The inputs of `labelledRows`: the label read, and at most `newest` rows. */
export type LabelledRowsAsk = Pick<LabelledRead, "label" | "state" | "select" | "run"> & { newest: number; };

/** A pull request as the gate compares it: its number, its files and the rows its body declares it closes. */
export type ComparablePr = { number: number; files: string[]; changedFiles: number; closes: number[]; held: boolean; repo?: string; repoKey?: string; };

/** The options of `comparablePrFiles`: the tracker whose rows a `Closes` is read against. */
export type ComparableSeams = { trackerRepo?: string; };
