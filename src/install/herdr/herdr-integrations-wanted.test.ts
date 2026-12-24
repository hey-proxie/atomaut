// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr and its surroundings are stand-ins
import { test } from "node:test";
import assert from "node:assert/strict";
import { world } from "../herdr-upkeep/herdr-upkeep-fixture.ts";

test("HEY-341: a host without opencode installs no opencode integration and logs nothing of it", () => {
  const host = world({ opencode: "not installed", opencodeOn: "nowhere", fail: ["integration install opencode"] });
  const { said, failed } = host.run();
  assert.deepEqual([said, failed], [[], []]);
  assert.ok(!host.calls.includes("integration install opencode"), host.calls.join(", "));
});

test("HEY-341: a host with opencode, by its program on the PATH, still has the integration installed", () => {
  assertInstalls("path");
});

test("HEY-341: a host with opencode, by its config directory alone, still has the integration installed", () => {
  assertInstalls("config");
});

function assertInstalls(opencodeOn: "path" | "config"): void {
  const host = world({ opencode: "not installed", opencodeOn });
  assert.deepEqual(host.run().said, ["reinstalled herdr's opencode integration (it was not installed; now current (v13))"]);
  assert.ok(host.calls.includes("integration install opencode"));
}
