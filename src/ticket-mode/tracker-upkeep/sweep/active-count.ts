// @ts-check
/** The recorded count of active tickets moved by a ticket filed or archived. */
import type { TrackerUpkeep } from "../index.types.ts";

/** `record` with `by` more active tickets than it says, when it was ever counted. PURE. */
export const withActive = (record: TrackerUpkeep, by: number): TrackerUpkeep => (record.active === null ? record : { ...record, active: record.active + by });
