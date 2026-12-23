// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the labels are the fake code host's world; nothing here reaches GitHub
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { prLabels } from "./pr-hold.ts";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import { fakePull } from "./plugins/fakes/code-host-pulls.ts";

let host = createFakeCodeHost();
beforeEach(() => { host = createFakeCodeHost(); substituteCodeHost(host); });
afterEach(() => forgetActivation());
const REPO = "a11ign/agent-org";

test("a pull request's labels are the code host's, and one with none is the empty list (a read that worked and found no holder)", () => {
  fakePull(host.rowsWorld, 5, { labels: ["hold:worker-1", "ready"] });
  fakePull(host.rowsWorld, 6);
  assert.deepEqual(prLabels(5, REPO), ["hold:worker-1", "ready"]);
  assert.deepEqual(prLabels(6, REPO), []);
});

test("NEVER `[]` ON FAILURE: a pull request the code host does not have, a read it refuses and a code host with no rows are each null", () => {
  fakePull(host.rowsWorld, 5, { labels: ["hold:worker-1"] });
  assert.equal(prLabels(99, REPO), null, "a pull request that cannot be read");
  host.rowsWorld.failures.set("heldPullLabelsOf", new Error("HTTP 502"));
  assert.equal(prLabels(5, REPO), null, "a refused read: the hold would be handed out on the strength of a network error");
  substituteCodeHost({ ...host, rows: undefined });
  assert.equal(prLabels(5, REPO), null, "a code host that cannot be reached");
});
