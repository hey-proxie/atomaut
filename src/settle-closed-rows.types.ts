/** One page of the walk over the closed rows: the numbers so far, the cursor to advance from, and whether it is finished. */
export type ClosedRowWalk = { numbers: number[]; after: string | null; done: boolean };
