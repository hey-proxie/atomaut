import type { TrackerWriting } from "../../contracts/tracker-records.types.ts";

/** A check of the tracker's writing declaration, run with the writing the tracker declares. */
export type WritingCheck = (writing: TrackerWriting) => void;
