/** The verdict a `product-manager` assessment of a row's call count is written from. */
export type RowCallCountVerdict = {
  /** The call count the signal's prompt named. */
  calls: number;
  /** Whether the row is split. */
  split: boolean;
  /** A note written after the verdict; empty for none. */
  note?: string;
};
