/** The answer a counted `moveStatus` gives: moved, or refused with a reason. */
export type MoveAnswer = { moved: true } | { moved: false, notOnBoard: boolean, reason: string };

/** The board as `board-snapshot.ts` records it, narrowed to the three fields the classifier reads. */
export type Item = { number: number | null, state: string | null, status: string | null };

/** One page of closed rows as the code host answers it: its row numbers, and the cursor of the next page. */
export type ClosedRowsPage = { numbers: number[]; hasNextPage: boolean; endCursor: string | null };

/** A host operation, handed the request it is made with, which may carry the runner the read is made through. */
export type HostOperation = (request: { run?: unknown }) => unknown;
