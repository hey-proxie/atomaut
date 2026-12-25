/** A fleet-gated row that is held back from the batch, with the reason it is held. */
export interface FleetWaiting {
  number: number;
  reason: string;
}

/** The fleet batch split into the rows that go in it and the rows waiting outside it. */
export interface FleetBatchPartition {
  batch: any[];
  waiting: FleetWaiting[];
}
