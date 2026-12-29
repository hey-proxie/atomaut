import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";

/** A tracker with an archived ticket, and what was done to it. */
export type ArchivedWorld = Readonly<{ source: TicketSource; filed: Map<string, string>; blockers: string[]; attached: string[]; descriptions: Map<string, string>; parents: (string | null)[] }>;

/** What a write that needs the archived ticket is refused with. */
export type Refusal = () => Error;

/** One create the tracker recorded. */
export type Recorded = Readonly<{ id: string; key: string; input: Readonly<Record<string, unknown>>; team: string }>;

/** A tracker that keeps what was recorded on itself. */
export type RecordingSource = TicketSource & { recorded: string[] };
