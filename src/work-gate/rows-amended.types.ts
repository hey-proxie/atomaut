/** One comment of a row as `gh` lists it: its body, and its id when it has one. */
export type RowComment = { body?: string; id?: string; };

/** A row with the comments read for it, for the amendment check. */
export type ClaimedRowComments = { number?: number; comments?: RowComment[]; };

/** One amendment a claimed row carries: what kind it is, the id that names it in the order's key, and what it says in words. */
export type AmendmentMarker = { kind: string; id: string; says: string; };

/** The order a claimed row that was amended earns: the session that holds it, and the question the session must answer. */
export type ClaimedRowAmendedOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** The inputs of one amended order: the claimed row, the session holding it, and the amendments it carries. */
export type AmendedOrderInput = { row: any; session: string; markers: AmendmentMarker[]; };

/** The inputs of the amended prompt: the claimed row, and the amendments it carries. */
export type AmendedPromptInput = { row: any; markers: AmendmentMarker[]; };
