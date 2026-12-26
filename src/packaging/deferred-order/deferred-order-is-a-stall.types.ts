import type { orderStallReading } from "../../org-health/overdue-readings.ts";

/** The stalled orders a reading is given: deferred orders and standing queues, each with the moment it began. */
export type Stalled = Parameters<typeof orderStallReading>[0]["stalled"];
