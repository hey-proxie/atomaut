import type { ObserveSpec } from "./observe/watch-model.types.ts";

/** A check the board takes on: what it watches for, and the ticket that asked it to. */
export type Adopted = Readonly<{ spec: ObserveSpec; by: string }>;
