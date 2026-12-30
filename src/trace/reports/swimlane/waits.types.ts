import type { TraceEvent } from "../../store.ts";

/** Records the end of a label that was put on, at the given instant. */
export type LabelCloser = (put: TraceEvent, to: number) => void;
