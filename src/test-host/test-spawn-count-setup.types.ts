/** The preload module, as this file loads it: its exports, such as `countsDirectory`. */
export type Counter = typeof import("./test-spawn-count-preload.ts");
