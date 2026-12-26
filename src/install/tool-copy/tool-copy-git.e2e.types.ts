import type { World } from "./index.types.ts";

/** Makes the history of one contract case, so each case has its own folders. */
export type WorldMaker = () => World;
