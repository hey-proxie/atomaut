import assert from "node:assert/strict";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { assertIsolatedRuntime, scratchEnvironment } from "./scratch.ts";

test("an isolated core's environment holds no path of the user's and nothing of the caller's", () => {
  const { HOME, XDG_RUNTIME_DIR, XDG_STATE_HOME, XDG_CONFIG_HOME, ...rest } = scratchEnvironment("/tmp/hc-scratch", 1000);
  for (const folder of [HOME, XDG_RUNTIME_DIR, XDG_STATE_HOME, XDG_CONFIG_HOME]) {
    assert.equal(path.dirname(folder ?? ""), "/tmp/hc-scratch");
  }
  assert.deepEqual(rest, { HC_SESSION: "c", SHELL: "/bin/sh", PATH: "/usr/bin:/bin", HERDR_RELEASES_URL: "http://127.0.0.1:9" });
  assert.ok(Object.values(rest).every((value) => !value.includes(homedir())));
});

test("the user's own runtime folder is refused, also when none is set, since hc would then start systemd services", () => {
  for (const runtime of [undefined, "", "/run/user/1000", "/run/user/1000/", "/run/user/1000/inside"]) {
    assert.throws(() => assertIsolatedRuntime(runtime, 1000), /is the user's own/, String(runtime));
  }
  assert.doesNotThrow(() => assertIsolatedRuntime("/run/user/10001", 1000));
  assert.doesNotThrow(() => assertIsolatedRuntime("/tmp/hc-scratch/r", 1000));
});
