/** A hung command for a test: the process ids of its shell and its child, and what ends them, also when it is disposed. */
export type HungCommand = Readonly<{ pids: readonly number[]; end: () => Promise<void>; [Symbol.asyncDispose]: () => Promise<void> }>;
