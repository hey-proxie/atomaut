import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../../src/plugins/fakes/code-host.ts";
import { reviewingHelpers } from "../../../src/plugins/handed-to-plugins/reviewing-helpers.ts";
import { paneFixture } from "../../../src/ticket-mode/fixtures/pane/pane-fixtures.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { keepSeat } from "../engine/engine-state.ts";
import { atomicReviewerPort } from "../port.ts";
import { PR_URL } from "./port-fixture.ts";
import { REVIEWER_ENDED_CONFIRM_MS } from "./reviewer-status.ts";

const REF = { pr: PR_URL, head: "h1" };
const MENU = paneFixture("resume-menu");

/** A Claude reviewer-7 whose pane shows the resume menu, listed by herdr as `status`: the port, the clock and every herdr call. */
async function claudeOnMenu(status: string) {
  await loadReviewerGate();
  const calls: string[][] = [];
  const state = { status, now: 0 };
  const run = (arguments_: string[]): string => {
    calls.push(arguments_);
    if (arguments_.includes("agent") && arguments_.includes("read")) return MENU;
    if (arguments_.includes("list")) return JSON.stringify({ result: { workspaces: [{ label: "reviewer-7", workspace_id: "w7", agent_status: state.status }] } });
    return JSON.stringify({ type: "ok" });
  };
  const file = { stateDir: temporaryDirectory("reviewer-resume-menu-"), log: () => {} };
  keepSeat(file, "reviewer-7", { head: "h1", engine: "claude", model: "opus" });
  const helpers = reviewingHelpers({ session: "tickets", run, runAsync: async (arguments_) => run(arguments_), codeHost: () => createFakeCodeHost(), clones: {}, instance: "work", heads: new Map([["reviewer-7", "h1"]]) });
  const port = atomicReviewerPort(helpers, { now: () => state.now, engines: { readLimits: async () => ({ kind: "missing" }), file } });
  const typed = () => calls.filter((arguments_) => arguments_.includes("send-keys") || arguments_.includes("prompt"));
  return { port, state, typed };
}

test("HEY-481: a Claude reviewer on the resume menu is stuck when blocked and ended when idle, and no key is pressed", async () => {
  const blocked = await claudeOnMenu("blocked");
  const answer = await blocked.port.unblock(REF);
  assert.ok(answer !== null && "stuck" in answer, JSON.stringify(answer));
  const idle = await claudeOnMenu("idle");
  assert.equal(await idle.port.settled(REF), "working");
  idle.state.now = REVIEWER_ENDED_CONFIRM_MS;
  assert.equal(await idle.port.settled(REF), "ended");
  assert.deepEqual([blocked.typed(), idle.typed()], [[], []]);
});
