import type { RowFacts } from "./in-build.types.ts";

/** A held row whose pull request carries opposite verdicts at one head. */
export type Disputed = { row: RowFacts; review: NonNullable<RowFacts["openPrReview"]>; dispute: NonNullable<NonNullable<RowFacts["openPrReview"]>["dispute"]> };

/** What writing the dispute's label takes: the runner, the log and the tracker. */
export type LabelDependencies = { run: (arguments_: string[]) => string; log: (line: string) => void; repo: string };
