/** A comment on a row, with its author, its time and its body. */
export type Comment = { author: string, at: string, body: string };
/** A `needs:chairman` row as the test seeds it: its number, its label times and its comments. */
export type Row = { number: number, labelled: string[], comments: Comment[] };
