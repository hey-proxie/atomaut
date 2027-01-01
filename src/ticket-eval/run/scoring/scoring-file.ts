/**
 * `held-out/scoring.json` of a case: in `held-out/`, so no builder can read it.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { HELD_OUT_DIR } from "../../capture/capture.ts";
import { jsonOf } from "../../fields.ts";
import type { Scoring } from "./scoring.types.ts";

const pathIn = (caseFolder: string): string => join(caseFolder, HELD_OUT_DIR, "scoring.json");

/** The scoring of the case in `caseFolder`, or null when it was never calibrated. THROWS on a file of another version. */
export function readScoring(caseFolder: string): Scoring | null {
  const path = pathIn(caseFolder);
  if (!existsSync(path)) return null;
  const scoring = jsonOf(readFileSync(path, "utf8"), path) as Scoring;
  if (scoring.version !== 1) throw new Error(`${path} is not a scoring of version 1: delete it, then calibrate the case again`);
  return scoring;
}

/** Removes the scoring of the case in `caseFolder`, before it is measured again: one that could not be is then not scored by the old one. */
export const removeScoring = (caseFolder: string): void => rmSync(pathIn(caseFolder), { force: true });

/** Writes the `scoring` of the case in `caseFolder`, in one move. */
export function writeScoring(caseFolder: string, scoring: Scoring): void {
  const path = pathIn(caseFolder);
  writeFileSync(`${path}.new`, `${JSON.stringify(scoring, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${path}.new`, path);
}
