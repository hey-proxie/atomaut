/** A verdict a gate printed, with the sentence it printed it in. */
export type GateVerdict = { verdict: string; line: string; };

/** A gate run as recorded in docs/board/reported: what ran, what it printed, who ran it and when. A stored entry may lack any of them. */
export type RecordedGate = { at?: string; command?: string; output?: string; reportedBy?: string; note?: string };
