import type { LabJobRecord } from "./lab-job-orders.types.ts";

/** What one start of the gate's reader found: the directory it read, and the records in it. */
export type LabJobReading = { directory: string; read: LabJobRecord[] };
