/** What the cost guard read of the decision log: too few comparable routes to say anything, or the two means over the same rows. */
export type RouteCostReading =
  | { kind: "too-few"; compared: number }
  | { kind: "read"; compared: number; providerMean: number; fallbackMean: number; costlier: boolean };
