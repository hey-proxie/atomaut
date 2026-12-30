import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import { prLabels } from "../pr-hold.ts";
import type { HostState } from "./pr-hold-labels.types.ts";

const hostState: HostState = { host: createFakeCodeHost() };
beforeEach(() => { hostState.host = createFakeCodeHost(); substituteCodeHost(hostState.host); });
afterEach(() => forgetActivation());
const REPO = "a11ign/agent-org";

test("a pull request's labels are the code host's, and one with none is the empty list (a read that worked and found no holder)", () => {
  fakePull(hostState.host.rowsWorld, 5, { labels: ["hold:worker-1", "ready"] });
  fakePull(hostState.host.rowsWorld, 6);
  assert.deepEqual(prLabels(5, REPO), ["hold:worker-1", "ready"]);
  assert.deepEqual(prLabels(6, REPO), []);
});

test("NEVER `[]` ON FAILURE: a pull request the code host does not have, a read it refuses and a code host with no rows are each null", () => {
  fakePull(hostState.host.rowsWorld, 5, { labels: ["hold:worker-1"] });
  assert.equal(prLabels(99, REPO), null, "a pull request that cannot be read");
  hostState.host.rowsWorld.failures.set("heldPullLabelsOf", new Error("HTTP 502"));
  assert.equal(prLabels(5, REPO), null, "a refused read: the hold would be handed out on the strength of a network error");
  substituteCodeHost({ ...hostState.host, rows: undefined });
  assert.equal(prLabels(5, REPO), null, "a code host that cannot be reached");
});
