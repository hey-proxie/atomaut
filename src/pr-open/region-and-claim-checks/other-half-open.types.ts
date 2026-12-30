import type { OpenPullsReader, RegionRow } from "../region-and-claim-checks.types.ts";

/** What the other half of a row that spans repositories is read from. */
export type OtherHalfReads = { prRepo: string; openPulls: OpenPullsReader; };

/** One row, with the repository that is not this tree's, as its other half is asked for. */
export type OtherHalfRow = { row: RegionRow; key: string; prRepo: string; openPulls: OpenPullsReader; };

/** One repository of a row's Region, asked for its open pull requests. */
export type OtherRepositoryRead = { row: RegionRow; repo: string; spans: string; key: string; openPulls: OpenPullsReader; };
