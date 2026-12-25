/** One holder's scenario: its row kind, its open pull requests, its status by minute, the last minute ticked and the delivery delay. */
export type Scenario = { keyed?: boolean; regimeOff?: boolean; prs?: object[]; status?: (minute: number) => string; until: number; deliverAfter?: number };

/** An order the claim-stall tick makes, as these tests read it: its cause key and, for a release, the reason. */
export type IdleOrder = { causeKey: string; release?: { why: string } };

/** A test body that is given the temporary directory it may write to. */
export type ScratchBody<T> = (directory: string) => T;

/** The options of a holder's pull request: whether its check run is still in progress. */
export type PrOptions = { pending?: boolean };
