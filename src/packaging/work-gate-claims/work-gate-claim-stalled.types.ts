/** How a marked comment is written: how long before now it was posted, the seat that wrote it and the account that posted it. */
export type MarkedCommentOptions = { minutesAgo: number; role: string; author?: string };

/** A reading of a claimed row that may name the reason it released the row. */
export type ReadingWithWhy = { why?: string };
