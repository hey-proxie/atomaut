import type { CirclePr, CircleRow } from "../../org-health/board-truth-and-access-readings.types.ts";

/** A pull request as the shelved-circle reader takes it. */
export type Pr = CirclePr;

/** The open rows the shelved-circle reader takes. */
export type Rows = CircleRow[];

/** One order the gate tick gives for a circle, as the test reads it. */
export type CircleOrder = { subject: string; session: string; prompt: string; };
