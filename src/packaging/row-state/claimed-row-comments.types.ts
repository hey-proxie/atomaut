/** How the end-of-row read (`newestCommentsOf`) is answered: from the world, refused, or with an answer that carries no row. */
export type EndRead = "answer" | "throws" | "null" | "carries no row";

/** The options of a fake code host holding claimed rows. */
export interface ClaimedHostOptions { end?: EndRead }

/** A row of a page of claimed rows, with its number and its comments. */
export interface PageRow { number: number; comments: object[] }
