import type { ListenSourceDependencies } from "./listen-source.types.ts";
import type { HintedReads } from "./read-requests.types.ts";

/** The board's reads for hints, and what a listener needs of it, where the code host can listen. */
export type PoolReads = HintedReads & Readonly<{ listening?: Pick<ListenSourceDependencies, "listen" | "pulls"> }>;
