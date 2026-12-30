import type { LinkFs } from "../../index.types.ts";

/** The filesystem and the tree whose `node_modules` the clone's entries are linked into. */
export type CloneEntriesRequest = { fs: LinkFs; path: string; modules: string; };

/** A tree and the `node_modules` directory its entries are linked into. */
export type TreeModules = { path: string; modules: string; };
