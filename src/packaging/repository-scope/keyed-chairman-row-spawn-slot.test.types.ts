/** Who added the priority label to row `n`, by the row's number. */
export type RowLabeller = (rowNumber: number) => string;

/** An order the tick offers for a row, as far as this test reads it. */
export interface RowOrder {
  cause: string;
  startFresh?: boolean;
  prompt: string;
}

/** A step that runs while standard error is muted. */
export type QuietStep = () => void;
