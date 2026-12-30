import type { StepRow } from "./run-detail-model/steps.types.ts";
/** The props of the steps list: its rows. */
export type StepsProps = Readonly<{ steps: readonly StepRow[] }>;
