// @ts-check
/**
 * The runs and check records the tests of the After-merge checks are made of.
 */
import assert from "node:assert/strict";

import type { CheckRecord, ChecksFile } from "../check-record.types.ts";
import { closeCheck } from "../checks.ts";
import type { ClosedHow } from "../checks.types.ts";

export const DAY = 24 * 60 * 60 * 1000;
export const run = (key: string, lines: readonly string[], finishedAt?: number) => ({
  ticket: { key, url: `https://linear.app/a11ign/issue/${key}` }, ...(finishedAt !== undefined && { finishedAt }), afterMerge: lines.map((line) => ({ line, owner: null })),
});

/**
 * The file once `id` is closed, which must succeed.
 * @param file the checks file the check is in
 * @param id the check's id
 * @param how how the check closed, and when
 * @param how.result how the check closed, passed by default
 * @param how.at when it closed, in milliseconds
 */
export function closed(file: ChecksFile, id: string, how: ClosedHow = {}): ChecksFile {
  const { result = "passed", at = 5000 } = how;
  const answer = closeCheck(file, id, { request: { result, evidence: "the board showed it", by: "person" }, now: at });
  assert.ok(answer.ok, `${id} closes`);
  return answer.file;
}

export const record = (id: string, fields: Partial<CheckRecord> = {}): CheckRecord => ({ id, key: id.split("#", 1)[0], url: null, line: "a line", owner: null, runner: "agent", listedAt: 0, state: "open", ...fields });
export const fileOf = (...checks: CheckRecord[]): ChecksFile => ({ checks: Object.fromEntries(checks.map((one) => [one.id, one])) });
