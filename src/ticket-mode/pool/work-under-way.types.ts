/** One piece of work a pool has started and not yet seen end. */
export type HeldPromise = Readonly<{ name: string; work: Promise<unknown> }>;
