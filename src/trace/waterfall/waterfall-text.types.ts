/**
 * The options the waterfall's text takes: what a render is titled and read at, and whether a run is its phase's only one.
 */

/** What a waterfall is rendered under: the row's title and when the reading was taken. */
export type RenderInput = { title: string; now: number; };

/** Whether a run is its phase's only one, whose totals its header line already carries. */
export type RunLinesOptions = { alone: boolean; };
