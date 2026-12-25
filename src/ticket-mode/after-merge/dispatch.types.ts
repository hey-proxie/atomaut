// @ts-check
import type { CheckRecord } from "./check-record.types.ts";

/** A change to one check: the record it becomes, or null when the check stays as it is. */
export type CheckChange = (check: CheckRecord) => CheckRecord | null;
