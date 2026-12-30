/** A Done-when item that names a reading of the live system after the merge; `evidence` is the phrase that said so, `rows` is always empty (the shape of {@link UnfinishableItem}). */
export type LiveCheckItem = { text: string; kind: "live-check"; evidence: string; rows: number[]; };

/** The filing clock and the number of the build row, whose own quotes are not live readings. */
export type LiveCheckOptions = { now?: Date; self?: number; };
