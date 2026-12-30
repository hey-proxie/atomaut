import type { Rec } from "../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { MessageRecord } from "./transcript-record.types.ts";
import type { CallBefore } from "./turn-reading/calls-before.types.ts";

/** One API message of a transcript: its id, the positions of its first and last records, and the record that holds it. */
export type MessageGroup = { id: string; first: number; last: number; record: MessageRecord };

/** The wake a turn at a given time belongs to, and the subjects its record names. */
export type Owner = (at: number) => { id: string | null; row: number | null; pr: number | null; repo: string | null; rows?: number[]; prs?: number[]; cause: string | null; causeKey: string | null };

/** The several subjects a wake's key named, when it named several. */
export type ListedSubjects = { rows?: number[]; prs?: number[]; };

/** What `turnsOf` reads: the records of the read and what the turns need of them. */
export type TurnsReadInput = { records: Rec[]; groups: MessageGroup[]; session: string; transcript: string; owner: Owner; priorAt: number | null; sinceCall: Rec[]; rowRepository: string; before: Map<string, CallBefore>; };

/** What one turn needs of its read, as `turnOf` takes it. */
export type TurnRead = { records: Rec[]; timeBefore: (number | null)[]; timeline: Rec[]; assistantAt: (number | null)[]; sinceCall: Rec[]; before: Map<string, CallBefore>; owner: Owner; session: string; transcript: string; rowRepository: string; };

/** Where one API message sits in the records: its id, and the positions of its first and last blocks. */
export type MessagePosition = { id: string; first: number; last: number; };

/** The effort a turn ran at, when the record carried one. */
export type EffortField = { effort?: string };

/** A content block, which may carry a type. */
export type TypedBlock = { type?: string; };
