// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { CLEAR_SETTLE_MS } from "../../wake/fyi-queue.ts";
import { SETTLE_TEST_CLOCK_ENV, settleWaitMs } from "../../wake/fyi-delivery-and-limits.ts";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

const HOST_DIR = fileURLToPath(new URL("../../../host/", import.meta.url));

const namesTheClock = (text: string) => text.includes(SETTLE_TEST_CLOCK_ENV);

test("#3769 (1): the settle waits what it always did unless a test clock is set -- and the clock can only SHORTEN it", () => {
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, {}), CLEAR_SETTLE_MS, "no variable: the real five seconds");
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "0" }), 0);
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "250" }), 250);
  assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: "60000" }), CLEAR_SETTLE_MS, "a stray large value never slows the tick");
  for (const typo of ["", "fast", "-1", "1.5", "5s", " 0"]) {
    assert.equal(settleWaitMs(CLEAR_SETTLE_MS, { [SETTLE_TEST_CLOCK_ENV]: typo }), CLEAR_SETTLE_MS, `"${typo}" is ignored, so a typo waits the real time`);
  }
});

test("#3769 (2): in a PROCESS, the clock reaches the real blocking sleep: `clearContext` with no injected sleep returns at once", () => {
  const wake = fileURLToPath(new URL("../../wake/fyi-queue.ts", import.meta.url));
  const probe = `import(${JSON.stringify(wake)}).then(({ clearContext, CLEAR_SETTLE_MS }) => {`
    + " const at = Date.now(); const refused = clearContext(() => '', 'probe');"
    + " console.log(JSON.stringify({ refused, ms: Date.now() - at, real: CLEAR_SETTLE_MS })); });";
  const ran = spawnSync(process.execPath, ["-e", probe], { encoding: "utf8", env: { ...process.env, [SETTLE_TEST_CLOCK_ENV]: "0" } });
  const { refused, ms, real } = JSON.parse(ran.stdout);
  assert.equal(refused, null, `the command landed; got ${ran.stderr}`);
  assert.ok(ms < real / 2, `with the clock at 0 the settle took ${ms} ms against a real ${real}`);
});

test("#3769 (3): nothing under the host's unit files sets the test clock (the positive control is the scan itself)", () => {
  const files = readdirSync(HOST_DIR, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  assert.ok(files.some((name) => name === "work-tick.service.in"), `the scan must reach the tick's unit; it read ${files.join(", ")}`);
  assert.ok(namesTheClock(`Environment=${SETTLE_TEST_CLOCK_ENV}=0`), "the marker recognises a unit that DID set it");
  const offenders = files.filter((name) => namesTheClock(readFileSync(join(HOST_DIR, name), "utf8")));
  assert.deepEqual(offenders, [], "a unit that sets the test clock would make the production tick settle in no time");
});
