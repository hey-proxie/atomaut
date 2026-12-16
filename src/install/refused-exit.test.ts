// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over a given environment
/** HEY-71, HEY-123: under launchd (`AGENT_ORG_REFUSED_EXIT=0`) a refusal exits 0, so `KeepAlive { SuccessfulExit = false }` does not restart it; every other exit, and every other environment, is left alone. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { launchdExit, REFUSED_EXIT, REFUSED_EXIT_ENV, withoutRefusedExit } from "./refused-exit.ts";

const UNDER_LAUNCHD = { AGENT_ORG_REFUSED_EXIT: "0" };

test("the refusal is exit 2 and the variable is AGENT_ORG_REFUSED_EXIT, which plists already installed carry", () => {
  assert.equal(REFUSED_EXIT, 2);
  assert.equal(REFUSED_EXIT_ENV, "AGENT_ORG_REFUSED_EXIT");
});

test("under launchd a refusal exits 0, with a line that says why", () => {
  assert.deepEqual(launchdExit("ticket:ui", 2, UNDER_LAUNCHD), { code: 0, line: "agent-org ticket:ui: refused (exit 2); exiting 0 so launchd does not restart a refusal" });
});

test("under launchd success, a failure and a signal pass through, so launchd restarts what a restart can mend", () => {
  for (const code of [0, 1, 3, 128 + 9, 128 + 15]) assert.deepEqual(launchdExit("ticket:ui", code, UNDER_LAUNCHD), { code, line: null });
});

test("without the variable, or with another value, a refusal stays 2", () => {
  for (const env of [{}, { AGENT_ORG_REFUSED_EXIT: "" }, { AGENT_ORG_REFUSED_EXIT: "1" }]) assert.deepEqual(launchdExit("ticket:ui", 2, env), { code: 2, line: null });
});

test("the variable is taken out of the program's environment, and nothing else is", () => {
  assert.deepEqual(withoutRefusedExit({ ...UNDER_LAUNCHD, PATH: "/usr/bin", AGENT_ORG_HOST: "/h.json" }), { PATH: "/usr/bin", AGENT_ORG_HOST: "/h.json" });
  const untouched = { PATH: "/usr/bin" };
  assert.equal(withoutRefusedExit(untouched), untouched);
});
