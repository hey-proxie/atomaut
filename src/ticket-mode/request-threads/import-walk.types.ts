import type { ReadModule } from "./synchronous-calls.types.ts";

/** The modules a walk reached, and the edges it did not follow. */
export type WalkResult = { reached: Set<string>; cut: Set<string> };

/** How a walk reads a module, null when there is none, and the edges it does not follow, `from -> to`, each with why. */
export type WalkOptions = { read: ReadModule; cuts?: Readonly<Record<string, string>> };

/** A walk under way: what it reached and cut so far, and the modules still to visit. */
export type Walking = WalkResult & { waiting: string[] };
