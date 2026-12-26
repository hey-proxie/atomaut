/** How a temporary entry module runs: whether the crash-exit preload is loaded before it. */
export type EntryRunOptions = { preload: boolean };

/** The stubs of a tick checkout: the source written as the work-gate stub, and the statements the wake stub runs when it runs as the child. */
export type TickStubs = { gate: string; wake: string };
