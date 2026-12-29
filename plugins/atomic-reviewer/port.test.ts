import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../src/lib/present.ts";
import { hasFeatures } from "../../src/plugins/has-features.ts";
import { INSIDE } from "../../src/review/review-trust.ts";
import { loadReviewerGate } from "../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { REVIEW_CAUSE } from "./port.ts";
import type { SpawnedRecord } from "./port.types.ts";
import { at, atomicReviewerPort, BLOCK_STATUS, claiming, FIRST_CLAIM, ghFor, herdr, PR_URL, refusalOf, REPLY, startingPort } from "./port/port-fixture.ts";
import type { Status } from "./port/port-fixture.types.ts";

test("the atomic reviewer refuses a pull request whose author is outside the org, and starts nothing", async () => {
  await loadReviewerGate();
  const herd = herdr(new Map());
  const spawned: unknown[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1", outside: true })),
    spawn: async (order) => { spawned.push(order); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }) });
  const started = await port.start({ pr: PR_URL, head: "h1" });
  assert.match("refusal" in started ? started.refusal : "", /outside the org/);
  assert.deepEqual(spawned, []);
  assert.equal(herd.calls.some((arguments_) => arguments_.includes("prompt")), false, "no prompt is sent");
});

test("the atomic reviewer starts the gate's reviewer in the tickets' session for an org pull request, and is live for its head only", async () => {
  await loadReviewerGate();
  const listed = new Map<string, string>();
  const herd = herdr(listed);
  const spawned: SpawnedRecord[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1" })),
    spawn: async (order, _agents, options) => { spawned.push({ order, cwd: options.cwd }); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }) });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  assert.deepEqual(spawned, [{ order: { session: "reviewer-7", cause: REVIEW_CAUSE, causeKey: `${PR_URL}@h1`, trust: INSIDE }, cwd: "/work/pr-7" }]);
  const prompt = present(herd.calls.find((arguments_) => arguments_.includes("prompt")), "the herdr call that prompts the reviewer");
  assert.deepEqual(prompt.slice(0, 5), ["--session", "tickets", "agent", "prompt", "reviewer-7"]);
  assert.equal(await port.live({ pr: PR_URL, head: "h1" }), false, "not live until herdr lists its workspace");
  listed.set("reviewer-7", "working");
  assert.equal(await port.live({ pr: PR_URL, head: "h1" }), true, "live for the head it was started for");
  assert.equal(await port.live({ pr: PR_URL, head: "h2" }), false, "not live for a head it was not started for");
});

test("A11-156: a re-review another instance already holds is refused, and an approved head is refused a re-review", async () => {
  await loadReviewerGate();
  const otherClaim: Status = { id: 3, context: "agent-org/review", created_at: at(Date.now() - 5 * 60_000), description: `claimed by laptop at ${at(Date.now() - 5 * 60_000)}, lease 60 min` };
  const held = startingPort({ statuses: [FIRST_CLAIM(), BLOCK_STATUS(), otherClaim] });
  const heldAnswer = await held.port.start({ pr: PR_URL, head: "h1" }, { doneWhen: null, rereview: { replies: [REPLY] } });
  assert.match("refusal" in heldAnswer ? heldAnswer.refusal : "", /another instance \(`laptop`\) holds the review/);
  const approved: Status = { id: 4, context: "agent-org/review", created_at: at(Date.now() - 60_000), description: `convinced by work at ${at(Date.now() - 60_000)}` };
  const done = startingPort({ statuses: [FIRST_CLAIM(), BLOCK_STATUS(), approved] });
  const doneAnswer = await done.port.start({ pr: PR_URL, head: "h1" }, { doneWhen: null, rereview: { replies: [REPLY] } });
  assert.match("refusal" in doneAnswer ? doneAnswer.refusal : "", /its review at h1 is already posted \(convinced by work/);
  assert.deepEqual([held.spawned, done.spawned], [[], []]);
});

test("the atomic reviewer starts nothing for a head whose checks have not settled green", async () => {
  await loadReviewerGate();
  const herd = herdr(new Map());
  const spawned: unknown[] = [];
  const checks = [{ name: "gate", status: "IN_PROGRESS", conclusion: null }];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1", checks })),
    spawn: async (order) => { spawned.push(order); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }) });
  const started = await port.start({ pr: PR_URL, head: "h1" });
  assert.match("refusal" in started ? started.refusal : "", /have not settled green/);
  assert.deepEqual(spawned, []);
});

test("A11-549: a head not settled green gets its reviewer when the pool says it is red only for approval coverage, and is told its checks have not settled", async () => {
  await loadReviewerGate();
  const herd = herdr(new Map());
  const checks = [{ name: "deliberateRefusals", status: "COMPLETED", conclusion: "FAILURE" }];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1", checks })),
    spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }),
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }) });
  assert.match(refusalOf(await port.start({ pr: PR_URL, head: "h1" })), /have not settled green/, "without the flag the refusal stands");
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: null, approvalOnlyRed: true }), { label: "reviewer-7" });
  const sent = present(herd.calls.find((arguments_) => arguments_.includes("prompt")), "the herdr call that prompts the reviewer").join(" ");
  assert.match(sent, /Correction to that line: this head's checks have not settled green/);
  assert.match(sent, /`deliberateRefusals`/);
  assert.match(sent, /are red, cancelled or still waiting only for your review or for a hold that keeps the pull request from merging; neither is a reason to wait or to block/);
  assert.doesNotMatch(sent, /your verdict is what clears them/);
  assert.doesNotMatch(sent, /an earlier commit was approved/);
});

for (const [name, view, expected] of [
  ["passes the reported head and its branch to the checkout", { headRefName: "feat/x" }, { head: "h1", branch: "feat/x" }],
  ["passes no expected head to the checkout when the view names no branch", {}, undefined],
] as const) {
  test(`HEY-262: the start ${name}`, async () => {
    await loadReviewerGate();
    const asked: unknown[] = [];
    const { codeHost } = ghFor({ head: "h1" });
    assert.ok(hasFeatures(codeHost, "peekReviewState"));
    const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herdr(new Map()).run, mint: async () => null,
      codeHost: { ...codeHost, peekReviewState: (url) => { const state = codeHost.peekReviewState(url); return state === null ? null : { ...state, view: { ...state.view, ...view } }; } },
      spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }),
      checkout: async (options) => { asked.push(options.expected); return { path: "/work/pr-7", head: "h1" }; } });
    await port.start({ pr: PR_URL, head: "h1" });
    assert.deepEqual(asked, [expected]);
  });
}
