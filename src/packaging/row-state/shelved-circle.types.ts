import type { CirclePr, CircleRow } from "../../org-health/board-truth-and-access-readings.types.ts";

/** A pull request as the shelved-circle reader takes it. */
export type Pr = CirclePr;

/** The open rows the shelved-circle reader takes. */
export type Rows = CircleRow[];
