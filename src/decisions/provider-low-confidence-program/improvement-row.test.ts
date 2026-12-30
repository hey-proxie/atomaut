import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { fileRefusalReason } from "../../row-file/issue-body-and-region-checks.ts";
import { bodyFromArgv } from "../../row-file/issue-body-and-region-checks/filing-arguments.ts";
import { improvementArgv, improvementBody, regionFiles, windowText } from "./improvement-row.ts";
import { DAY, HOUR, LOW, readingOf } from "./low-confidence.test.support.ts";
import { lowConfidenceQuestions } from "./low-questions.ts";


test("the Region names files that exist, keyed because they are in another repository, for every use whose module still asks", () => {
  const root = new URL("../../../", import.meta.url).pathname;
  for (const use of ["wake-triage", "duplicate-row"]) assertRegionNamesRealFiles(root, use);
  for (const use of ["some-future-use", "model-routing"]) assert.deepEqual(regionFiles(use), ["src/decisions/decision-provider.ts", "src/decisions/decision-provider.test.ts"]);
});

function assertRegionNamesRealFiles(root: string, use: string): void {
  const files = regionFiles(use);
  assert.ok(files.length >= 4, `${use} names its module, its test and the adapter's`);
  for (const file of files) assert.ok(existsSync(join(root, file)), `${use}: ${file} is not in this repository`);
}

test("the body and argv pass row-file's OWN validators, so the filer is not refused for its shape", () => {
  const reading = readingOf(LOW);
  const [row] = lowConfidenceQuestions(reading);
  const argv = improvementArgv(row, reading);
  const project = temporaryDirectoryForFile("provider-low-confidence-cwd-");
  mkdirSync(join(project, ".agent-org"));
  assertBodyPassesRowFile(project, argv);
});

function assertBodyPassesRowFile(project: string, argv: string[]): void {
  const before = process.cwd();
  try {
    process.chdir(project);
    assert.equal(fileRefusalReason(bodyFromArgv(argv)), null, "the body names a Region, an Acceptance and an Open-check that row-file accepts");
  } finally {
    process.chdir(before);
  }
}

test("the Open-check is pasted from the formatter, the Acceptance names the question's own tests, and the done-when check is the --question command", () => {
  const reading = readingOf(LOW);
  const [row] = lowConfidenceQuestions(reading);
  const body = improvementBody(row, reading);
  assert.match(body, /\$ node src\/decisions\/provider-confidence\.ts --since 1d\nProvider confidence, /);
  assert.match(body, /pnpm exec rstest run --config scripts\/rstest\/rstest\.config\.\* src\/decisions\/decision-provider\.test\.ts/);
  assert.doesNotMatch(body, /\bnpx\b|\bnpm (run|ci|install|test|exec)/, "the tool's remedies say pnpm (remedies-say-pnpm.test.ts)");
  assert.match(body, /node src\/decisions\/provider-low-confidence\.ts --question=model-routing\/score` run with `--since` set to a window that starts AFTER that release/);
});

test("the window is spelled the way `--since` reads it back", () => {
  const spans = [HOUR, 6 * HOUR, DAY, 7 * DAY].map((windowMs) => windowText(readingOf([], windowMs)));
  assert.deepEqual(spans, ["1h", "6h", "1d", "7d"]);
});
