// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the real preflight shell is driven with `true`, `echo`, `cat` and `sleep`, never `gh` or the tracker
/** The real shell is what these prove, so they start one; the gate itself is unit tested with an injected executor in `preflight.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { shellPreflight } from "./preflight.ts";

test("shellPreflight: exit status and output of a real shell command, in the instance's own environment", async () => {
  assert.deepEqual(await shellPreflight("true", 5000), { status: 0, timedOut: false, output: "" });
  assert.deepEqual(await shellPreflight("echo hello; exit 3", 5000), { status: 3, timedOut: false, output: "hello\n" });
  const stderrRun = await shellPreflight("echo oops >&2; exit 1", 5000);
  assert.equal(stderrRun.output, "oops\n", "what a command prints on stderr is read too");
  const probeRun = await shellPreflight("echo $PREFLIGHT_PROBE", 5000);
  assert.equal(probeRun.output, "\n", "a variable the instance does not have is empty");
});

test("shellPreflight: a command that outlives its time is stopped and says it timed out", async () => {
  const run = await shellPreflight("sleep 5", 200);
  assert.equal(run.timedOut, true);
});

test("shellPreflight: a command is given no input to wait on", async () => {
  const run = await shellPreflight("cat; echo done", 5000);
  assert.deepEqual([run.status, run.output], [0, "done\n"]);
});
