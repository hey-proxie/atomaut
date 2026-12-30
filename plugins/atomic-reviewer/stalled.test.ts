/** HEY-260: what the atomic reviewer does with a stalled reviewer: reads its pane, continues it, retires it although herdr calls it working, and starts a replacement on the fallback model. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { createFakeCodeHost } from "../../src/plugins/fakes/code-host.ts";
import { reviewingHelpers } from "../../src/plugins/handed-to-plugins/reviewing-helpers.ts";
import { REPO } from "../../src/project/project-identity.ts";
import { loadReviewerGate } from "../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { atomicReviewerPort, CONTINUE_WORDS } from "./port.ts";
import type { ReviewerSettings, Seams } from "./port/port-context.types.ts";
import { FROZEN_ROW_MS } from "./port/reviewer-status.ts";
import { answeredReviewDiff } from "./review-diff.test.support.ts";
import type { FallbackHow, ModelOrder, PortForOptions, SeatStatus } from "./stalled.types.ts";

const PR = `https://github.com/${REPO}/pull/7`;
const LABEL = "reviewer-7";
const REF = { pr: PR, head: "h1" };
const ROW = "• Ran npm test\n\n• Working (3m • esc to interrupt)\n\n› \n";
const CAPACITY = readFileSync(new URL("fixtures/capacity-pane.txt", import.meta.url), "utf8");

test("progress reads the pane's error, and marks an idle reviewer as one", async () => {
  await loadReviewerGate();
  assert.match(JSON.stringify(await portFor({ status: "working" }).port.progress(REF)), /"error":"Reconnecting\.\.\. 5\/5 \.\.\. Selected model is at capacity/);
  const idle = await portFor({ status: "idle" }, { pane: "• Gave up\n\n› \n" }).port.progress(REF);
  assert.equal(idle !== null && "idle" in idle && idle.idle, true);
});

test("HEY-443: a pane that shows its working row is not idle, although herdr says so: it shows that between the steps of a turn", async () => {
  await loadReviewerGate();
  for (const pane of [CAPACITY, "• Ran npm test\n\n• Working (3m • esc to interrupt)\n\n› \n", "✻ Thinking…\n❯ \n  ⏵⏵ bypass permissions on · esc to interrupt\n", "❯ \n  ⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt · ↓ to manage\n", "• Working (3m • esc to interrupt) · 1 background terminal running\n› \n"]) {
    const read = await portFor({ status: "idle" }, { pane }).port.progress(REF);
    assert.equal(read !== null && "idle" in read, false, pane);
  }
  const quoted = await portFor({ status: "idle" }, { pane: "The pane says `esc to interrupt` while it works.\n\n› \n" }).port.progress(REF);
  assert.equal(quoted !== null && "idle" in quoted, true, "a sentence that names the keys is not the row");
});

/** Asserts that the pane of `run`, its row's timer at `timer`, is not idle, and moves the clock on. */
async function assertRunning(run: ReturnType<typeof watched>, timer: string): Promise<void> {
  const { screen } = run;
  screen.pane = `• Working (${timer} • esc to interrupt)\n\n› \n`;
  assert.equal(await run.isIdle(), false, timer);
  screen.at += FROZEN_ROW_MS;
}

/** A port over a herdr whose reviewer's status and pane the test changes, its clock the test's, answering whether each read is idle. */
function watched() {
  const screen = { status: "done", pane: ROW, at: 1_000_000 };
  const port = portFor({ status: "done" }, { seams: { now: () => screen.at }, screen }).port;
  const isIdle = async (): Promise<boolean> => {
    const read = await port.progress(REF);
    return read !== null && "idle" in read;
  };
  return { screen, isIdle };
}

/** A port with `settings`, `seams` and the `pane` it shows over a herdr that lists the status of `seat` for the reviewer and shows the capacity pane, or what `screen` says as it changes; an `esc` leaves it idle. Every herdr call is kept. */
function portFor(seat: SeatStatus, { settings = {}, seams = {}, pane = CAPACITY, screen }: PortForOptions = {}) {
  const calls: string[][] = [];
  const listed = { ...seat };
  const run = async (arguments_: string[]): Promise<string> => {
    calls.push(arguments_);
    if (arguments_.includes("send-keys")) listed.status = "idle";
    if (arguments_.includes("agent") && arguments_.includes("read")) return screen?.pane ?? pane;
    if (arguments_.includes("workspace") && arguments_.includes("list")) return JSON.stringify({ result: { workspaces: listed.status === null ? [] : [{ label: LABEL, workspace_id: "w7", agent_status: screen?.status ?? listed.status }] } });
    return JSON.stringify({ result: {} });
  };
  const codeHost = createFakeCodeHost("worker-bot");
  codeHost.seedPull(REPO, 7, { head: "h1", state: "open", trust: "inside", settled: true, reviews: [] });
  const helpers = reviewingHelpers({ session: "tickets", run: () => "", runAsync: run, codeHost: () => codeHost, clones: {}, instance: "work", heads: new Map([[LABEL, "h1"]]) });
  const port = atomicReviewerPort(helpers, { reviewDiff: answeredReviewDiff().reviewDiff, sleep: async () => {}, ...seams }, settings);
  const sent = () => calls.filter((arguments_) => arguments_.includes("send-keys") || arguments_.includes("prompt")).map((arguments_) => arguments_.at(-1));
  return { port, calls, sent };
}

test("HEY-550: a pane herdr reads done whose working row has not changed for 12 s is history, so it is idle", async () => {
  await loadReviewerGate();
  const { screen, isIdle } = watched();
  assert.equal(FROZEN_ROW_MS, 12_000);
  assert.equal(await isIdle(), false, "the first read");
  screen.at += FROZEN_ROW_MS - 1;
  assert.equal(await isIdle(), false, "just short of the time");
  screen.at += 1;
  assert.equal(await isIdle(), true);
});

test("HEY-550: a row whose timer moves is a running turn, and a changed text or a working herdr starts the time again", async () => {
  await loadReviewerGate();
  const moving = watched();
  for (const timer of ["3m", "4m", "5m", "6m"]) await assertRunning(moving, timer);
  const between = watched();
  assert.equal(await between.isIdle(), false);
  between.screen.status = "working";
  between.screen.at += FROZEN_ROW_MS;
  assert.equal(await between.isIdle(), false, "herdr's working is never overridden");
  between.screen.status = "done";
  assert.equal(await between.isIdle(), false, "the time starts again");
  between.screen.at += FROZEN_ROW_MS;
  assert.equal(await between.isIdle(), true);
  between.screen.pane = "• Done\n\n› \n";
  assert.equal(await between.isIdle(), true, "no working row is idle at once");
  between.screen.pane = ROW;
  assert.equal(await between.isIdle(), false, "a row drawn after that is new");
});

test("progress is null for a blocked reviewer, which `unblock` owns, one that is not there, and another head", async () => {
  await loadReviewerGate();
  assert.equal(await portFor({ status: "blocked" }).port.progress(REF), null);
  assert.equal(await portFor({ status: null }).port.progress(REF), null);
  assert.equal(await portFor({ status: "working" }).port.progress({ pr: PR, head: "h2" }), null);
});

test("nudge sends one esc to a working reviewer, then the continue message", async () => {
  await loadReviewerGate();
  const { port, sent } = portFor({ status: "working" });
  assert.deepEqual(await port.nudge(REF), { prompted: true });
  assert.deepEqual(sent(), ["esc", CONTINUE_WORDS]);
});

test("nudge sends no esc to a reviewer that is not working", async () => {
  await loadReviewerGate();
  const { port, sent } = portFor({ status: "idle" });
  assert.deepEqual(await port.nudge(REF), { prompted: true });
  assert.deepEqual(sent(), [CONTINUE_WORDS]);
});

test("retire refuses a working reviewer, and takes a stalled one", async () => {
  await loadReviewerGate();
  const seams: Seams = { removeCheckout: async () => null, exists: () => false };
  const healthy = portFor({ status: "working" }, { seams });
  assert.match(JSON.stringify(await healthy.port.retire(PR)), /is still working, and is retired once it is not/);
  const stalled = portFor({ status: "working" }, { seams });
  assert.deepEqual(await stalled.port.retire(PR, { stalled: true }), { retired: true, report: null });
  assert.ok(stalled.calls.some((arguments_) => arguments_.includes("close")), "its workspace is closed");
});

test("start uses the fallback model only when it is asked and set", async () => {
  await loadReviewerGate();
  const started = async (settings: ReviewerSettings, how?: FallbackHow) => {
    const orders: ModelOrder[] = [];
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
