import type { deliver } from "../wake/fyi-queue.ts";

/** An order as `deliver` takes it. */
export type Order = Parameters<typeof deliver>[0][number];
