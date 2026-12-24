// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, the checkout, the spawn and the clock are injected; nothing is spawned
/** HEY-260: what the atomic reviewer does with a stalled reviewer: reads its pane, continues it, retires it although herdr calls it working, and starts a replacement on the fallback model. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeCodeHost } from "../../src/plugins/fakes/code-host.ts";
import { reviewingHelpers } from "../../src/plugins/reviewing-helpers.ts";
import { REPO } from "../../src/project/project-identity.ts";
import { loadReviewerGate } from "../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { atomicReviewerPort, CONTINUE_WORDS, type ReviewerSettings, type Seams } from "./port.ts";
import { answeredReviewDiff } from "./review-diff.test.support.ts";

const PR = `https://github.com/${REPO}/pull/7`;
const LABEL = "reviewer-7";
const REF = { pr: PR, head: "h1" };
const CAPACITY = readFileSync(new URL("./fixtures/capacity-pane.txt", import.meta.url), "utf8");

/** A port with `settings` and `seams` over a herdr that lists the status of `seat` for the reviewer and shows the capacity pane; an `esc` leaves it idle. Every herdr call is kept. */
function portFor(seat: { status: string | null }, { settings = {}, seams = {} }: Readonly<{ settings?: ReviewerSettings; seams?: Seams }> = {}) {
  const calls: string[][] = [];
  const listed = { ...seat };
  const run = async (args: string[]): Promise<string> => {
    calls.push(args);
    if (args.includes("send-keys")) listed.status = "idle";
    if (args.includes("agent") && args.includes("read")) return CAPACITY;
    if (args.includes("workspace") && args.includes("list")) return JSON.stringify({ result: { workspaces: listed.status === null ? [] : [{ label: LABEL, workspace_id: "w7", agent_status: listed.status }] } });
    return JSON.stringify({ result: {} });
  };
  const codeHost = createFakeCodeHost("worker-bot");
  codeHost.seedPull(REPO, 7, { head: "h1", state: "open", trust: "inside", settled: true, reviews: [] });
  const helpers = reviewingHelpers({ session: "tickets", run: () => "", runAsync: run, codeHost: () => codeHost, clones: {}, instance: "work", heads: new Map([[LABEL, "h1"]]) });
  const port = atomicReviewerPort(helpers, { reviewDiff: answeredReviewDiff().reviewDiff, sleep: async () => {}, ...seams }, settings);
  const sent = () => calls.filter((args) => args.includes("send-keys") || args.includes("prompt")).map((args) => args.at(-1));
  return { port, calls, sent };
}

test("progress reads the pane's error, and marks an idle reviewer as one", async () => {
  await loadReviewerGate();
  assert.match(JSON.stringify(await portFor({ status: "working" }).port.progress!(REF)), /"error":"Reconnecting\.\.\. 5\/5 \.\.\. Selected model is at capacity/);
  const idle = await portFor({ status: "idle" }).port.progress!(REF);
  assert.equal(idle !== null && "idle" in idle && idle.idle, true);
});

test("progress is null for a blocked reviewer, which `unblock` owns, one that is not there, and another head", async () => {
  await loadReviewerGate();
  assert.equal(await portFor({ status: "blocked" }).port.progress!(REF), null);
  assert.equal(await portFor({ status: null }).port.progress!(REF), null);
  assert.equal(await portFor({ status: "working" }).port.progress!({ pr: PR, head: "h2" }), null);
});

test("nudge sends one esc to a working reviewer, then the continue message", async () => {
  await loadReviewerGate();
  const { port, sent } = portFor({ status: "working" });
  assert.deepEqual(await port.nudge!(REF), { prompted: true });
  assert.deepEqual(sent(), ["esc", CONTINUE_WORDS]);
});

test("nudge sends no esc to a reviewer that is not working", async () => {
  await loadReviewerGate();
  const { port, sent } = portFor({ status: "idle" });
  assert.deepEqual(await port.nudge!(REF), { prompted: true });
  assert.deepEqual(sent(), [CONTINUE_WORDS]);
});

test("retire refuses a working reviewer, and takes a stalled one", async () => {
  await loadReviewerGate();
  const seams: Seams = { removeCheckout: async () => null, exists: () => false };
  const healthy = portFor({ status: "working" }, { seams });
  assert.match(JSON.stringify(await healthy.port.retire(PR)), /is still working, and is retired once it is not/);
  const stalled = portFor({ status: "working" }, { seams });
  assert.deepEqual(await stalled.port.retire(PR, { stalled: true }), { retired: true, report: null });
  assert.ok(stalled.calls.some((args) => args.includes("close")), "its workspace is closed");
});

test("start uses the fallback model only when it is asked and set", async () => {
  await loadReviewerGate();
  const started = async (settings: ReviewerSettings, how?: { fallback: true }) => {
    const orders: { model?: string }[] = [];
    const { port } = portFor({ status: null }, { settings, seams: {
      spawn: async (order) => { orders.push(order); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
      checkout: async () => ({ path: "/work/pr-7", head: "h1" }), mint: async () => null,
    } });
    const answer = await port.start(REF, undefined, how);
    assert.ok("label" in answer, JSON.stringify(answer));
    return orders[0].model;
  };
  assert.equal(await started({ fallbackModel: "gpt-spare" }, { fallback: true }), "gpt-spare");
  assert.equal(await started({ fallbackModel: "gpt-spare" }), undefined);
  assert.equal(await started({}, { fallback: true }), undefined);
});
