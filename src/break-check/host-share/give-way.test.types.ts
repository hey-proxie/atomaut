/** The shapes only `give-way.test.ts` makes. */
/** A step of a handover, and the look made while it waits. */
export type HandoverPart = "release" | "shrink" | "park" | "look" | "take";

/** A check of a test whose slot, lease and time are made up: whether it has a `slot` of its own and a `lease`, which the board `parks`; whether a waiter `stays`, how long `take` takes, and what is told of each part as it starts. */
export type MadeUpCheck = Readonly<{ slot?: boolean; lease?: boolean; parks?: boolean; stays?: boolean; isShared?: boolean; backMs?: number; during?: (part: HandoverPart) => void }>;

/** A lease of a test of `jobs` cores that can use `most` (0 for none named), or a fixed one when `isFixed`. */
export type MadeUpCores = Readonly<{ jobs?: number; most?: number; isFixed?: boolean }>;
