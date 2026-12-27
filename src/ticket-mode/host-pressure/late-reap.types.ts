import type { rig } from "./watch.test.support.ts";

/** A test's made-up host. */
export type MadeUpHost = ReturnType<typeof rig>;

/** What a test's process moves at each look. */
export type Moving = { pid?: number; bytes?: number };
