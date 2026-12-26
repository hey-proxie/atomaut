import type { RunStatus } from "../../../src/ticket-mode/board-view/view-types-and-filters.types.ts";

/** The status the rail has chosen (null is All runs), and how to choose another. */
export type RunFilter = Readonly<{ filter: RunStatus | null; choose: (status: RunStatus | null) => void }>;
