/**
 * `src/agents/herdr-agents.ts`: EVERY herdr CALL TAKES A `session`, AND EVERY ONE DEFAULTS TO THE ORG'S.
 *
 * The org's callers pass nothing, so each call must still name `--session org` when the option is absent: that is
 * the half that proves the default session is unchanged. Ticket mode passes its own session, so each call
 * must name exactly that one and never `org`: that is the half that keeps its workers out of the org's listing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { agentStartArguments } from "../herdr-agents/agent-start.ts";
import { closedNoteAsync } from "../herdr-agents/close-workspace.ts";
import { openPaneAsync } from "../herdr-agents/open-pane.ts";
import { ORG_SESSION } from "../herdr-agents/org-session.ts";
import { readAgents, readAgentSessions } from "./herdr-agents.ts";

/** A herdr that answers each verb the way the live one does, recording every argv. */
function herdr() {
  const calls: string[][] = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    if (arguments_.includes("create")) return JSON.stringify({ result: { root_pane: { pane_id: "w1:p1" }, workspace: { workspace_id: "w1" } } });
    if (arguments_.includes("workspace") && arguments_.includes("list")) return JSON.stringify({ result: { workspaces: [{ label: "NBF-1", agent_status: "idle" }] } });
    if (arguments_.includes("agent") && arguments_.includes("list")) return JSON.stringify({ result: { agents: [{ name: "NBF-1", agent_session: { value: "u-1" } }] } });
    return JSON.stringify({ type: "ok" });
  };
  return { run, later: async (arguments_: string[]) => run(arguments_), calls, sessions: () => calls.map((arguments_) => arguments_[arguments_.indexOf("--session") + 1]) };
}

test("the org's session is `org`", () => {
  assert.equal(ORG_SESSION, "org");
});

test("absent, every call is made in the org's session, exactly as before the move", async () => {
  const fakeHerdr = herdr();
  assert.deepEqual(await openPaneAsync(fakeHerdr.later, "worker-1", { env: {} }), { pane: "w1:p1", workspace: "w1" });
  await closedNoteAsync(fakeHerdr.later, "w1");
  readAgents({ run: fakeHerdr.run });
  readAgentSessions({ run: fakeHerdr.run });
  const start = agentStartArguments("worker-1", "claude", { pane: "w1:p1", agentTail: ["--model", "sonnet"] });
  assert.deepEqual(start, ["--session", "org", "agent", "start", "worker-1", "--kind", "claude", "--pane", "w1:p1", "--", "--model", "sonnet"]);
  assert.deepEqual(fakeHerdr.sessions(), ["org", "org", "org", "org"]);
});

test("named, every call is made in that session and never in the org's", async () => {
  const fakeHerdr = herdr();
  const session = "tickets";
  assert.deepEqual(await openPaneAsync(fakeHerdr.later, "NBF-1", { env: {}, cwd: "/w/NBF-1", session }), { pane: "w1:p1", workspace: "w1" });
  await closedNoteAsync(fakeHerdr.later, "w1", { session });
  assert.deepEqual(readAgents({ run: fakeHerdr.run, session }), [{ label: "NBF-1", status: "idle" }]);
  assert.deepEqual(readAgentSessions({ run: fakeHerdr.run, session }), new Map([["NBF-1", "u-1"]]));
  assert.equal(agentStartArguments("NBF-1", "claude", { pane: "w1:p1", agentTail: [], session })[1], session);
  assert.deepEqual(fakeHerdr.sessions(), [session, session, session, session]);
  assert.ok(fakeHerdr.calls[0].includes("--cwd") && fakeHerdr.calls[0].includes("/w/NBF-1"), "the cwd still reaches `workspace create`");
});

test("a workspace that names no pane is closed in the session it was opened in", async () => {
  const calls: string[][] = [];
  const run = async (arguments_: string[]) => {
    calls.push(arguments_);
    return JSON.stringify(arguments_.includes("create") ? { result: { workspace: { workspace_id: "w9" } } } : { type: "ok" });
  };
  const opened = await openPaneAsync(run, "NBF-2", { env: {}, cwd: undefined, session: "tickets" });
  assert.ok("refusal" in opened && opened.refusal.includes("(w9) was closed"), JSON.stringify(opened));
  assert.deepEqual(calls[1], ["--session", "tickets", "workspace", "close", "w9"]);
});
