/** Types of `queueing.ts`. */

/** The keys of the open tickets, and how many more tickets the day's ceiling takes. */
export type Queueing = Readonly<{ open: ReadonlySet<string>; left: number }>;
