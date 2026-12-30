import type { Admission } from "./admission.ts";
import type { AdmissionParts } from "./admission.types.ts";

/** What leases are parked and booked again with: what they are given with, and the admission that serves those who wait. */
export type ParkedParts = AdmissionParts & Readonly<{ admission: Admission }>;
