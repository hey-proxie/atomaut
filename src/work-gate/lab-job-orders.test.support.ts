/** Test support: what `lab-job-orders.test.ts` and its end-to-end file both use. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LabJobRecord } from "./lab-job-orders.types.ts";

export const FINISHED_AT = "2026-12-20T00:00:00.000Z";

export const record = (invocation: string, extra: Partial<LabJobRecord> = {}): LabJobRecord => ({
  schema: 1, job: "corpus-snapshot", row: 7, invocation, outcome: "success", exit: 0, finishedAt: FINISHED_AT, ...extra,
});

/** Write `records` as one file each into `directory`. */
export function writeRecords(directory: string, records: LabJobRecord[]): void {
  mkdirSync(directory, { recursive: true });
  for (const r of records) writeFileSync(join(directory, `${r.invocation}.json`), JSON.stringify(r));
}
