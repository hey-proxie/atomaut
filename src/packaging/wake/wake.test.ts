/**
 * Every export takes its `run` or its reader as a parameter, so the tests never start a running org.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { readAgents } from "../../agents/herdr-agents.ts";
import { forgetActivation } from "../../plugins/active.ts";

test("readAgents: herdr not answering is null, and an empty org is [] -- they are different answers", () => {
  assert.equal(readAgents({ run: () => { throw new Error("no socket"); } }), null);
  assert.equal(readAgents({ run: () => "not json" }), null);
  assert.deepEqual(readAgents({ run: () => JSON.stringify({ result: { workspaces: [] } }) }), []);
  assert.deepEqual(readAgents({ run: () => JSON.stringify({ result: { workspaces: [{ label: "ceo" }] } }) }),
    [{ label: "ceo", status: "unknown" }], "a workspace with no agent_status reads as unknown, not as idle");
});

afterEach(() => forgetActivation());
