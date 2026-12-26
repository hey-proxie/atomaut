/** One tick the crash tests run: the source of its gate, the code its stub wake runs, and code written before the tick to make it throw at import. */
export type Tick = { gate: string; wake?: string; tickPrefix?: string };
