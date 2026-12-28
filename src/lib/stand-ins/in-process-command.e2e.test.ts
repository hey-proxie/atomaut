/** The test support that runs a command in this process, under a real `node --test`: its report frames go past the command's captured output. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runNode } from "./canary-run-fixture.ts";

const HELPER = new URL("./in-process-command.test.support.ts", import.meta.url).href;

/** node runs no tests in a `--test` child of a test process, which this variable marks. */
const NESTED_RUN_MARK = "NODE_TEST_CONTEXT";

/** A test file of four tests; the third runs a command that waits, so results of the tests before it are reported while stdout is captured. */
const PROBE = String.raw`
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { inProcess } from ${JSON.stringify(HELPER)};
test("first", () => {});
test("second", () => {});
test("captures", async () => {
  const ran = await inProcess(async () => {
    process.stdout.write("a\n");
    await pause(50);
    process.stdout.write("b\n");
  });
  assert.equal(ran.stdout, "a\nb\n");
});
test("last", () => {});
`;

function assertEveryResultReported(directory: string): void {
  const { status, output } = probeRun(directory);
  assert.equal(status, 0, output);
  assert.deepEqual(output.matchAll(/^ok \d+ - (.+)$/gm).map((match) => match[1]).toArray(), ["first", "second", "captures", "last"]);
}

/**
 * The probe's run under `node --test`, in `directory`.
 * @param directory where the probe is written and run
 */
function probeRun(directory: string) {
  const probe = join(directory, "probe.test.mjs");
  writeFileSync(probe, PROBE);
  const withoutNestedMark = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== NESTED_RUN_MARK));
  return runNode({ dir: directory, env: withoutNestedMark }, directory, ["--test", "--test-reporter=tap", probe]);
}

test("under `node --test` a command run here keeps only its own output, and every result is still reported", () => {
  const directory = mkdtempSync(join(tmpdir(), "in-process-probe-"));
  try {
    assertEveryResultReported(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
