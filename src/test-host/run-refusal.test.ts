/**
 * What marking a refused run does with no report asked for, and when the mark cannot be written (HEY-461). Real guards write it in the end-to-end tests of each.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { isRunRefused, markPathOf, markRunRefused, SUMMARY_REPORT_ENV } from "./run-refusal.ts";
import type { Act } from "./run-refusal.types.ts";

/** What `act` says on stderr. */
function saidBy(act: Act): string[] {
  const said: string[] = [];
  const { error } = console;
  console.error = (line: string) => void said.push(line);
  runThenRestore(act, error);
  return said;
}

/** Run `act`, and put `error` back as `console.error` however it ends. */
function runThenRestore(act: Act, error: Console["error"]): void {
  try {
    act();
  } finally {
    console.error = error;
  }
}

test("with no report path set, marking does nothing", () => {
  const directory = temporaryDirectory("run-refusal-");
  const said = saidBy(() => {
    markRunRefused({}, directory);
    markRunRefused({ [SUMMARY_REPORT_ENV]: "" }, directory);
  });
  assert.deepEqual(readdirSync(directory), []);
  assert.equal(existsSync(markPathOf("")), false);
  assert.deepEqual(said, []);
});

test("each refused run adds its directory, and the run of any of them is refused and no other", () => {
  const [report, first, second, other] = ["report-", "first-", "second-", "other-"].map((prefix) => temporaryDirectory(`run-refusal-${prefix}`));
  const summaryPath = join(report!, "summary.json");
  for (const directory of [first!, second!]) markRunRefused({ [SUMMARY_REPORT_ENV]: summaryPath }, directory);
  assert.deepEqual([first!, second!, other!].map((root) => isRunRefused(summaryPath, root)), [true, true, false]);
  assert.equal(isRunRefused(summaryPath, process.cwd()), false, "the mark's last newline names no directory, the current one included");
});

test("a mark that cannot be written is said and does not throw, so the guard's own error is the run's", () => {
  const said = saidBy(() => markRunRefused({ [SUMMARY_REPORT_ENV]: join(temporaryDirectory("run-refusal-"), "gone", "summary.json") }));
  assert.match(said.join("\n"), /cannot mark this run as refused.*--fresh.*ENOENT/);
});
