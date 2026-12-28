import type * as testSpawnCountPreloadModule from "./test-spawn-count-preload.ts";

/** The preload module, as this file loads it: its exports, such as `countsDirectory`. */
export type Counter = typeof testSpawnCountPreloadModule;
