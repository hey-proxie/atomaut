/** Where the scan of a body's `Hand-run output` evidence stands: inside the section, or past it. */
export type EvidenceState = { inside: boolean; };

/** One line's step through the evidence scan: the lines it keeps, and the state after it. */
export type EvidenceStep = { lines: string[]; state: EvidenceState; };

/** Whether a line is the `Hand-run output` header, and any evidence it carries on its own line. */
export type HandRunOutputHeader = { matched: boolean; inline: string; };
