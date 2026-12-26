import type { Stage } from "./new-ticket-fixtures.ts";

/** A request that is still under way: not finished. */
export type UnderWay = Exclude<Stage, "done" | "failed">;
