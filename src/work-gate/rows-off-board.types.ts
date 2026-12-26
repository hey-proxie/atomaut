/** A row's board facts as the ticket port reads them: whether it is on Project 1, and what it is boarded as. */
export type BoardFacts = { number: number, title: string, createdMs: number, onBoard: boolean | null, boardedAs?: string };

/** An open row that is not on Project 1 past its grace, as `rowsOffBoard` names it. */
export type OffBoardCandidate = { number: number; repoKey?: string; title: string; };
