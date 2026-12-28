import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { forgetActivation } from "../../plugins/active.ts";
import { SETTLE_TEST_CLOCK_ENV } from "../../ticket-mode/seat-prompt/context-reset.ts";

afterEach(() => forgetActivation());

test("#3769 (2): in a PROCESS, the clock reaches the real blocking sleep: `clearContext` with no injected sleep returns at once", () => {
  const reset = fileURLToPath(new URL("../../ticket-mode/seat-prompt/context-reset.ts", import.meta.url));
  const probe = `import(${JSON.stringify(reset)}).then(({ clearContext, CLEAR_SETTLE_MS }) => {`
    + " const at = Date.now(); const refused = clearContext(() => '', 'probe');"
    + " console.log(JSON.stringify({ refused, ms: Date.now() - at, real: CLEAR_SETTLE_MS })); });";
  const ran = spawnSync(process.execPath, ["-e", probe], { encoding: "utf8", env: { ...process.env, [SETTLE_TEST_CLOCK_ENV]: "0" } });
  const { refused, ms, real } = JSON.parse(ran.stdout);
  assert.equal(refused, null, `the command landed; got ${ran.stderr}`);
  assert.ok(ms < real / 2, `with the clock at 0 the settle took ${ms} ms against a real ${real}`);
});
