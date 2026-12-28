/** A run whose holder may have been ended idle: the folder of its slot, its command's process, its slot, and when it took it (ms). */
export type IdleRun = Readonly<{ slotDir: string; pid: number; slot: number; since: number }>;

/** What the idle rule of a watch is told of its run: the slot, how long it may do nothing, and its label. */
export type IdleArgumentsInput = Readonly<{ slot: number; idleMs: number; label: string }>;
