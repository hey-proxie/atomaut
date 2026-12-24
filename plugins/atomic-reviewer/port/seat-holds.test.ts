// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git and the clock are all injected; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewingHelpers } from "../../../src/plugins/reviewing-helpers.ts";
import { REPO } from "../../../src/project/project-identity.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { atomicReviewerPort as portOver } from "../port.ts";
import { answeredReviewDiff } from "../review-diff.test.support.ts";
import { PR_URL, refusalOf, claiming, ghFor, herdr, atomicReviewerPort } from "./port-fixture.ts";

/** Lets the event loop run until `done` holds, so a test waits for a start to reach the step it is held at without a timer. */
async function until(done: () => boolean): Promise<void> {
  for (let turn = 0; turn < 1_000 && !done(); turn += 1) await new Promise<void>((resolve) => setImmediate(resolve));
  assert.ok(done(), "the start reached the step it is held at");
}

test("A11-379: a start in flight holds its seat: a second start is refused and runs no seam, close answers busy and retire a refusal; once the first settles the seat is free again", async () => {
  await loadReviewerGate();
  const herd = herdr(new Map());
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const spawned: unknown[] = [];
  const checkedOut: unknown[] = [];
  const removed: unknown[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1" })), exists: () => false,
    spawn: async (order) => { spawned.push(order); await held; return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async (args) => { checkedOut.push(args); return { path: "/work/pr-7", head: "h1" }; },
    removeCheckout: async (args) => { removed.push(args); return null; } });
  const first = port.start({ pr: PR_URL, head: "h1" });
  await until(() => spawned.length === 1);
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }), { refusal: `no reviewer for ${PR_URL}: a reviewer for it is still starting` }, "the seat is held");
  assert.deepEqual([checkedOut.length, spawned.length], [1, 1], "the second start made no checkout and no spawn");
  assert.deepEqual(await port.close({ pr: PR_URL, head: "h1" }), { state: "busy" }, "a close waits for the start");
  assert.match(refusalOf(await port.retire(PR_URL)), /still starting/, "a retire names that the reviewer is still starting");
  assert.deepEqual(removed, [], "and removes nothing");
  release();
  assert.deepEqual(await first, { label: "reviewer-7" });
  assert.deepEqual(await port.close({ pr: PR_URL, head: "h1" }), { state: "gone" }, "the seat answers a close once its start has settled");
  const again = await port.start({ pr: PR_URL, head: "h1" });
  assert.doesNotMatch(refusalOf(again), /still starting/, "a start after the first settled is not refused for it");
  assert.deepEqual(again, { label: "reviewer-7" });
  assert.deepEqual(await port.retire(PR_URL), { retired: true, report: null });
});

test("A11-379: the checkouts of two starts in one repository do not overlap: the second waits for the git work of the first, as it did when a start was one block", async () => {
  await loadReviewerGate();
  const other = `https://github.com/${REPO}/pull/8`;
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const events: string[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herdr(new Map()).run, ...claiming(ghFor({ head: "h1" })), exists: () => false,
    spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }),
    checkout: async ({ pr }) => { events.push(`begin ${pr}`); if (pr === 7) await held; events.push(`end ${pr}`); return { path: `/work/pr-${pr}`, head: "h1" }; } });
  const first = port.start({ pr: PR_URL, head: "h1" });
  await until(() => events.length === 1);
  const second = port.start({ pr: other, head: "h1" });
  for (let turn = 0; turn < 50; turn += 1) await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["begin 7"], "the second checkout has not begun while the first is under way");
  release();
  await Promise.all([first, second]);
  assert.deepEqual(events, ["begin 7", "end 7", "begin 8", "end 8"]);
});

test("A11-375: a reprompt while the seat is being retired is refused and fetches nothing, so the retire's dropped base ref is not fetched back", async () => {
  await loadReviewerGate();
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let removing = false;
  const diff = answeredReviewDiff();
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herdr(new Map()).run, ...claiming(ghFor({ head: "h1", base: "main" })), heads: new Map([["reviewer-7", "h1"]]),
    exists: () => false, reviewDiff: diff.reviewDiff, removeCheckout: async () => { removing = true; await held; return null; } });
  const retiring = port.retire(PR_URL);
  await until(() => removing);
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }), { refusal: `no reprompt for ${PR_URL}: its reviewer is being retired` });
  assert.deepEqual(diff.asked, [], "no diff was worked out, so no base was fetched");
  release();
  assert.deepEqual(await retiring, { retired: true, report: null });
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }), { prompted: true }, "POSITIVE CONTROL: once the retire settled, a reprompt goes ahead");
});

test("A11-379: a close or a retire under way holds the seat: a second close answers busy and a retire is refused, and each runs its steps once", async () => {
  await loadReviewerGate();
  const listed = new Map([["reviewer-7", "idle"]]);
  const herd = herdr(listed);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const heads = new Map([["reviewer-7", "h1"]]);
  let reached = 0;
  const port = portOver(reviewingHelpers({ session: "tickets", run: herd.run, codeHost: () => ghFor({ head: "h1" }).codeHost, clones: {}, instance: "work", heads,
    runAsync: async (args) => { if (args.includes("close")) { reached += 1; await held; } return herd.run(args); } }), { exists: () => false, removeCheckout: async () => null });
  const first = port.close({ pr: PR_URL, head: "h1" });
  await until(() => reached === 1);
  assert.deepEqual(await port.close({ pr: PR_URL, head: "h1" }), { state: "busy" }, "the second close waits");
  assert.match(refusalOf(await port.retire(PR_URL)), /still closing/, "a retire names what holds the seat");
  assert.match(refusalOf(await port.start({ pr: PR_URL, head: "h1" })), /still closing/, "and so does a start");
  release();
  assert.deepEqual(await first, { state: "closed" });
  assert.equal(herd.calls.filter((args) => args.includes("close")).length, 1, "the workspace was closed once");
  assert.deepEqual(await port.retire(PR_URL), { retired: true, report: null }, "the seat is free again once the close settled");
});

test("A11-379: a start that is refused, or that throws, frees its seat", async () => {
  await loadReviewerGate();
  const outside = ghFor({ head: "h1", outside: true });
  const refusedPort = atomicReviewerPort({ session: "tickets", instance: "work", run: herdr(new Map()).run, ...claiming(outside), spawn: async () => { throw new Error("not reached"); }, checkout: async () => ({ path: "/work/pr-7", head: "h1" }) });
  for (const attempt of [1, 2]) assert.match(refusalOf(await refusedPort.start({ pr: PR_URL, head: "h1" })), /outside the org/, `attempt ${attempt} is refused for the author, not for a start in flight`);
  assert.deepEqual(await refusedPort.close({ pr: PR_URL, head: "h1" }), { refusal: `no close for ${PR_URL}: reviewer-7 was not started for h1` }, "the refused start left the seat free");
  let spawns = 0;
  const throwing = atomicReviewerPort({ session: "tickets", instance: "work", run: herdr(new Map()).run, ...claiming(ghFor({ head: "h1" })),
    spawn: async (order) => { spawns += 1; if (spawns === 1) throw new Error("herdr fell over"); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }) });
  await assert.rejects(throwing.start({ pr: PR_URL, head: "h1" }), /herdr fell over/);
  const next = await throwing.start({ pr: PR_URL, head: "h1" });
  assert.doesNotMatch(refusalOf(next), /still starting/, "a start that threw does not hold the seat");
  assert.deepEqual(next, { label: "reviewer-7" });
});

test("a port given the heads a pool remembers is live for the head its reviewer was started for, across a restart", async () => {
  await loadReviewerGate();
  const herd = herdr(new Map([["reviewer-7", "working"]]));
  const heads = new Map([["reviewer-7", "h1"]]);
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1" })), heads });
  assert.equal(await port.live({ pr: PR_URL, head: "h1" }), true, "live for the remembered head");
  assert.equal(await port.live({ pr: PR_URL, head: "h2" }), false, "not live for a head it was not started for");
});
