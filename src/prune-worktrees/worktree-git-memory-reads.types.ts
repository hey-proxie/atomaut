import type { MemoryTree } from "./index.types.ts";

/** A read of one memory tree, answered with `T`. */
export type TreeRead<T> = (tree: MemoryTree) => T;
