import type { CheckedResult } from "../../src/ticket-mode/readiness/readiness-check.types.ts";
/** A ticket of the set the readiness check reads: its key, its title, its project when it has one, and its description. The set is read from the state directory, never the repository, because atomaut is public and the tickets are the organisation's own text. */
export type SetTicket = Readonly<{ key: string; title: string; project?: string; description: string }>;

/** One picked ticket checked: its result, and the tokens the call that checked it spent. */
export type CheckedTicket = { result: CheckedResult; tokens: number };
