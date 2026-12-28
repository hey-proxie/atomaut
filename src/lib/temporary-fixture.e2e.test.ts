/** A removal that once leaves a directory behind fails the test that made it, by name, and no other test. */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { runNode } from "./stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "./temporary-fixture.ts";

/** Makes the first removal of the second test's directory do nothing, as a `rmSync` beaten by a late writer does. */
const SKIP_ONE_REMOVAL = `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const remove = fs.rmSync;
let skipped = false;
fs.rmSync = (path, options) => {
  if (!skipped && String(path).includes("second-")) { skipped = true; return; }
  remove(path, options);
};
syncBuiltinESMExports();
`;

const threeTests = `
import { test } from "node:test";
import { temporaryDirectory } from ${JSON.stringify(new URL("./temporary-fixture.ts", import.meta.url).href)};
for (const name of ["first", "second", "third"]) test(name, () => { temporaryDirectory(name + "-"); });
`;

/** This process's environment, without the `NODE_TEST_CONTEXT` that would have a child `node --test` report to an outer one instead of printing. */
function environmentOutsideTestRun(): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  delete environment.NODE_TEST_CONTEXT;
  return environment;
}

test("the test whose directory is left behind is the one that fails, and its error names the directory", () => {
  const directory = temporaryDirectory("left-behind-run-");
  const childTemporary = join(directory, "tmp");
  mkdirSync(childTemporary);
  const preload = join(directory, "skip-one-removal.mjs");
  writeFileSync(preload, SKIP_ONE_REMOVAL);
  writeFileSync(join(directory, "three.test.ts"), threeTests);

  const shell = { dir: directory, env: { ...environmentOutsideTestRun(), TMPDIR: childTemporary } };
  const run = runNode(shell, directory, ["--import", pathToFileURL(preload).href, "--test", "--test-reporter=tap", "three.test.ts"]);

  assert.equal(run.status, 1, run.output);
  assert.deepEqual(run.output.match(/^(not )?ok \d+ - \w+$/gm), ["ok 1 - first", "not ok 2 - second", "ok 3 - third"], run.output);
  assert.ok(run.output.includes(`could not remove 1 test directory: ${join(childTemporary, "second-")}`), run.output);
  assert.deepEqual(readdirSync(childTemporary), []);
});
