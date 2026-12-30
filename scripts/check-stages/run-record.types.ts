/**
 * The types of `run-record.ts`.
 */

import type { StagedRun } from "../check-changed/check-stages.types.ts";

/** What one run leaves in the check log: when it started, the label that names its ticket, how its stages ended, the test files it ran, and whether the selection fell back to the whole suite. */
export interface RunRecord {
  at: number;
  label: string;
  run: StagedRun;
  testFiles: number;
  mode: "fallback" | "selected";
}

/** Writes one line of text somewhere it can be read later. */
export type LineWriter = (text: string) => void;
