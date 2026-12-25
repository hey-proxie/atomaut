import type { Lane } from "../ownership/lane-ownership.ts";

/** The lane ownership file as the lane labels read it: the lanes it lists. */
export type LaneFile = { lanes: Lane[]; };
