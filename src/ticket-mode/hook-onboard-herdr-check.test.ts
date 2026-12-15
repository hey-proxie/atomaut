// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; nothing is run
/** HEY-19: running onboard's herdr step on a scratch machine is let through for a worker and a verifier run. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { toolVerdict } from "./hook.ts";

/** A ticket's worker and the board's own verifier run, which the hook holds as a writer run. */
const RUNS = [{ name: "a worker", options: {} }, { name: "a verifier run", options: { writer: true } }] as const;

test("HEY-19: `onboard:herdr-check <dir>` is let through", () => {
  for (const { name, options } of RUNS) {
    for (const command of ["agent-org onboard:herdr-check /tmp/x/out", "~/.agent-org/tool/current/bin/agent-org onboard:herdr-check out"]) {
      assert.equal(toolVerdict("Bash", { command }, options).code, 0, `${name}: ${command}`);
    }
  }
});
