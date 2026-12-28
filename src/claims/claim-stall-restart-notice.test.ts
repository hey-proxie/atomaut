import assert from "node:assert/strict";
import { test } from "node:test";

import { readAgentSessions } from "../agents/herdr-agents.ts";
import { present } from "../lib/present.ts";

test("readAgentSessions: name to session id, an agent without an id left out, and null (never an empty map) when herdr could not be asked", () => {
  const listing = JSON.stringify({ result: { agents: [
    { name: "worker-9", agent: "claude", agent_session: { value: "bbb" } }, { name: "ceo", agent: "claude", agent_session: { value: "ccc" } },
    { name: "worker-4", agent: "claude" }, { agent: "claude", agent_session: { value: "ddd" } },
  ] } });
  assert.deepEqual([...present(readAgentSessions({ run: () => listing }), "the session ids read from the herdr listing")], [["worker-9", "bbb"], ["ceo", "ccc"]]);
  assert.equal(readAgentSessions({ run: () => { throw new Error("no herdr"); } }), null);
  assert.equal(readAgentSessions({ run: () => "not json" }), null);
  assert.equal(readAgentSessions({ run: () => JSON.stringify({ result: {} }) }), null);
  assert.deepEqual([...present(readAgentSessions({ run: () => JSON.stringify({ result: { agents: [] } }) }), "the session ids read from an empty agent list")], [], "[] is an answer: herdr listed nobody");
});
