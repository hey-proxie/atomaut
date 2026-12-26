/** What one run of the tick made of the `gh` stub: the argv of each call, and whether the completion file already existed then. */
export type Call = { argv: string[]; completionExisted: boolean };

/** The answers a fixture tick is given: its gate's source, and an edit to its work-tick.ts source. */
export type Tick = { gate: string; tickSource?: (original: string) => string };

/** The paths of one fixture tick: its directory, source, bin, ledger, completion record and `gh` log. */
export type TickPaths = { dir: string; src: string; bin: string; ledger: string; record: string; log: string };
