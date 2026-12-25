/**
 * The types of the `blocked` tick: the seats it is given, the instruction it sends, and what it reports.
 */

/** One seat of the listing: its label, and its status as the listing gives it. */
export type SeatListing = { label: string; status: string; };

/** Sends one instruction to a seat's label; throws when herdr cannot take it. */
export type SendInstruction = (label: string, text: string) => void;

/** Receives one line the tick reports. */
export type ReportLine = (line: string) => void;

/** Says whether a seat is on the limit menu. */
export type LimitMenuCheck = (label: string) => boolean;

/** The inputs of `tellBlocked`: the seats, the memory file, the sender, the reporter and the limit menu check. */
export type TellBlockedArguments = { roster: SeatListing[]; path: string; send: SendInstruction; report?: ReportLine; onLimitMenu?: LimitMenuCheck; };

/** What `tellBlocked` did: the sessions sent to, and the `blocked` labels still not told. */
export type TellBlockedResult = { sent: string[]; untold: string[]; };

/** Which blocked worker sessions are due an instruction, and which are already told. */
export type BlockedTellPlan = { send: string[]; told: string[]; };
