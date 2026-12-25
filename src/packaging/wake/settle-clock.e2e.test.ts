// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SETTLE_TEST_CLOCK_ENV } from "../../wake/fyi-delivery-and-limits.ts";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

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
