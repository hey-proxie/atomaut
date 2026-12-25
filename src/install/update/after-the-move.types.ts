import type { RepairRuns } from "../../plugins/manifest.ts";

/** The switches of a repair a test row carries: whether it answers not ok, and the run mode it declares. */
export type RepairOptions = { fails?: boolean; runs?: RepairRuns };
/** A step a test runs, which returns nothing. */
export type Work = () => void;
