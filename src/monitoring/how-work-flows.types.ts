// @ts-check
/** The parts of "How work flows" that only its test reads: what it opens on and picks, and the row that repeats. */
import type { Panel } from "./what-holds-us-back.types.ts";

/** The dashboard's time range and pickers. */
export type FlowsDashboard = Readonly<{ time: Readonly<{ from: string }>; templating: Readonly<{ list: readonly Readonly<{ name: string; includeAll: boolean }>[] }> }>;

/** A row panel, repeated for each value of a variable. */
export type RowPanel = Panel & Readonly<{ repeat?: string }>;
