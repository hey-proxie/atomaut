// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr is injected; nothing is spawned
/**
 * A prompt to a run's agent is asked of herdr without holding the board's loop.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { poolFixture } from "../pool-fixture.ts";
import { newPoolContext } from "../pool-context.ts";
import { agentTargetAsync, sendToAgentAsync } from "../../pool-resume/pool-resume.ts";
import type { PoolDependencies } from "../pool-seams.types.ts";
import type { HerdrAnswer } from "./pool-send-async.types.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";

const NEVER_USED = { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] };
const LISTING = JSON.stringify({ result: { workspaces: [{ label: "t-nbf-1", workspace_id: "w7", agent_status: "idle" }] } });

/**
 * A context whose herdr, synchronous or asynchronous, is the given function, recording every call each was asked.
 * @param answer what herdr answers to an asynchronous call, given its arguments
 */
function contextOver(answer: HerdrAnswer) {
  const made = poolFixture();
  const sync: string[][] = [];
  const asked: string[][] = [];
  const herdrAsync: NonNullable<PoolDependencies["herdrAsync"]> = (arguments_) => { asked.push(arguments_); return answer(arguments_); };
  const context = newPoolContext(made.store, { settings: made.settings, source: NEVER_USED, codeHost: {} as never, ...programStandIns(), hook: { node: "n", bin: "b" }, herdr: (arguments_) => { sync.push(arguments_); return "{}"; }, herdrAsync });
  return { ctx: context, sync, asked };
}

test("A11-282: a prompt to a run with a pane is asked of herdr through the async seam, in the board's session, and answers null", async () => {
  const { ctx, sync, asked } = contextOver(async () => "{}");
  assert.equal(await sendToAgentAsync(ctx, { name: "t-nbf-1", pane: "w7:p1" }, "carry on"), null);
  assert.deepEqual(asked, [["--session", "tickets", "agent", "read", "w7:p1", "--source", "visible"], ["--session", "tickets", "agent", "prompt", "w7:p1", "carry on"]], "the screen is read for a dialog first (HEY-427)");
  assert.deepEqual(sync, [], "nothing is asked of the synchronous call that holds the board thread");
});

test("A11-282: a run with no pane is found by herdr's listing, and the prompt goes to the root pane of its workspace", async () => {
  const { ctx, sync, asked } = contextOver(async (arguments_) => (arguments_.includes("list") ? LISTING : "{}"));
  assert.equal(await agentTargetAsync(ctx, { name: "t-nbf-1", pane: undefined }), "w7:p1");
  assert.equal(await sendToAgentAsync(ctx, { name: "t-nbf-1", pane: undefined }, "carry on"), null);
  assert.deepEqual(asked.at(-1), ["--session", "tickets", "agent", "prompt", "w7:p1", "carry on"]);
  assert.deepEqual(sync, []);
});

test("A11-282: a prompt herdr refuses answers herdr's reason, never throws", async () => {
  const { ctx } = contextOver(async () => { throw Object.assign(new Error("herdr exited 1"), { stderr: "the pane is busy\n" }); });
  const reason = await sendToAgentAsync(ctx, { name: "t-nbf-1", pane: "w7:p1" }, "carry on");
  assert.match(reason ?? "", /the pane is busy/);
});

test("A11-282: a run herdr lists no workspace for answers why it has no pane to reach, never throws", async () => {
  const { ctx, asked } = contextOver(async (arguments_) => (arguments_.includes("list") ? JSON.stringify({ result: { workspaces: [] } }) : "{}"));
  const reason = await sendToAgentAsync(ctx, { name: "t-nbf-1", pane: undefined }, "carry on");
  assert.match(reason ?? "", /herdr lists no workspace for t-nbf-1/);
  assert.equal(asked.some((arguments_) => arguments_.includes("prompt")), false, "nothing is sent to a pane that was not found");
});
