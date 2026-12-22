// no-token: none -- herdr, git and the clock are all injected; nothing is spawned
//
// THE ATOMIC REVIEWER'S PORT, as it was tested when it lived in `src/ticket-mode/reviewer-port.ts` (A11-161): the same tests, over the same fakes (herdr, `gh`, the code host), with the gate's own
// modules loaded for real, since the gate stays core's and reaches the port through `deps.reviewing`. `atomicReviewerPort` below makes the port the way the board does, from the helpers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../src/lib/tmp-fixture.ts";
import { reviewingHelpers } from "../../src/plugins/reviewing-helpers.ts";
import { INSIDE } from "../../src/review-trust.ts";
import { REPO } from "../../src/project-identity.ts";
import { loadReviewerGate } from "../../src/ticket-mode/reviewer-port.ts";
import { CI_COST_RULE } from "./ci-rule.ts";
import {
  EQUAL_PATCH_RULE, IMPOSSIBLE_BEFORE_MERGE_RULE, INSTALL_LINE_RULE, NO_TICKET_LINE,
  POST_MERGE_RULE, reviewDiffRule, reviewDiffWords,
} from "./prompt.ts";
import { REVIEW_CAUSE, atomicReviewerPort as portOver, type Seams } from "./port.ts";
import { answeredReviewDiff } from "./review-diff.test.support.ts";
import {
  BLOCK_STATUS, DONE_WHEN, FIRST_CLAIM, H1, H2, PR_URL, REPLY, at, atomicReviewerPort, claiming,
  diffPort, ghFor, herdr, refusalOf, review, startingPort, teardownPort, until, verdictFileIn,
  verdictLine, verdictPort, verdictTree,
} from "./port.test.support.ts";
import type { Status } from "./port.test.support.ts";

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
  assert.equal(herd.calls.some((args) => args.includes("prompt")), false, "no prompt is sent");
});

test("the atomic reviewer starts the gate's reviewer in the tickets' session for an org pull request, and is live for its head only", async () => {
  await loadReviewerGate();
  const listed = new Map<string, string>();
  const herd = herdr(listed);
  const spawned: { order: unknown; cwd: unknown }[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1" })),
    spawn: async (order, _agents, options) => { spawned.push({ order, cwd: options.cwd }); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }) });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  assert.deepEqual(spawned, [{ order: { session: "reviewer-7", cause: REVIEW_CAUSE, causeKey: `${PR_URL}@h1`, trust: INSIDE }, cwd: "/work/pr-7" }]);
  const prompt = herd.calls.find((args) => args.includes("prompt"))!;
  assert.deepEqual(prompt.slice(0, 5), ["--session", "tickets", "agent", "prompt", "reviewer-7"]);
  assert.equal(await port.live({ pr: PR_URL, head: "h1" }), false, "not live until herdr lists its workspace");
  listed.set("reviewer-7", "working");
  assert.equal(await port.live({ pr: PR_URL, head: "h1" }), true, "live for the head it was started for");
  assert.equal(await port.live({ pr: PR_URL, head: "h2" }), false, "not live for a head it was not started for");
});

test("the reviewer is asked the gate's own verdict prompt for the pull request and its head, which names the reviewer role file", async () => {
  await loadReviewerGate();
  const herd = herdr(new Map());
  const diff = answeredReviewDiff();
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1", base: "main" })),
    spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }),
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }), reviewDiff: diff.reviewDiff });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  const prompt = herd.calls.find((args) => args.includes("prompt"))!;
  const GATE_WORDS = "Ready (not a draft) #7 at `h1` has settled green checks and no verdict at that head. Review it per .agent-org/roles/reviewer.md and post the verdict as it says.";
  const DIFF_WORDS = reviewDiffWords({ base: "main", baseTip: "ba5e7140", mergeBase: "3e26eba5", head: "h1", files: ["src/a.ts"] });
  assert.equal(prompt[prompt.length - 1], `${GATE_WORDS}\n\n${DIFF_WORDS}\n\n${NO_TICKET_LINE}\n\n${CI_COST_RULE}\n\n${EQUAL_PATCH_RULE}\n\n${INSTALL_LINE_RULE}\n\n${IMPOSSIBLE_BEFORE_MERGE_RULE}\n\n${POST_MERGE_RULE}`,
    "the gate's own words, the pull request's own diff (A11-375), then (A11-156) what a start with no brief tells the reviewer");
});

test("HEY-275: what the board says of a checkout's packages is in the first review's prompt and the re-review's, and without it each prompt is what it was", async () => {
  await loadReviewerGate();
  const NOTE = "They are linked from the host's clone.";
  const promptFor = async (note: { note?: string }, brief?: Parameters<ReturnType<typeof atomicReviewerPort>["start"]>[1]): Promise<string> => {
    const herd = herdr(new Map());
    const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1", base: "main" })),
      spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }),
      checkout: async () => ({ path: "/work/pr-7", head: "h1", ...note }), reviewDiff: answeredReviewDiff().reviewDiff });
    assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, brief), { label: "reviewer-7" });
    return herd.calls.find((args) => args.includes("prompt"))!.at(-1)!;
  };
  const said = `About the packages of this checkout: ${NOTE}\n\n`;
  for (const brief of [undefined, { doneWhen: null, rereview: { replies: [] } }]) {
    const [before, after, ...more] = (await promptFor({ note: NOTE }, brief)).split(said);
    assert.deepEqual([`${before}${after}`, more], [await promptFor({}, brief), []]);
  }
});

test("A11-375: the start and the reprompt each work out the pull request's own diff against the base the code host names, and the prompt lists exactly its files and the rule for them", async () => {
  await loadReviewerGate();
  const files = ["src/a.ts", "src/b.ts"];
  const diff = answeredReviewDiff(files);
  const { port, prompts } = diffPort({ base: "release", reviewDiff: diff.reviewDiff });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN }), { prompted: true });
  assert.deepEqual(diff.asked, [{ pr: 7, session: "reviewer-7", base: "release", head: "h1" }, { pr: 7, session: "reviewer-7", base: "release", head: "h1" }],
    "asked at the start and again at the reprompt, for the base in the review state's view and the head being reviewed");
  const words = reviewDiffWords({ base: "release", baseTip: "ba5e7140", mergeBase: "3e26eba5", head: "h1", files });
  assert.equal(prompts().length, 2);
  assert.ok(prompts().every((prompt) => prompt.includes(words) && prompt.includes(reviewDiffRule("release"))), "each prompt states the diff the seam answered, and the rule that a Region finding names only its paths");
  assert.equal(prompts().some((prompt) => prompt.includes("origin/main...HEAD")), false, "and none tells the reviewer to work the files out itself");
});

test("A11-375: a diff that cannot be worked out starts no reviewer and sends no prompt, at the start and at a reprompt, with its reason", async () => {
  await loadReviewerGate();
  const refusing: Seams["reviewDiff"] = async () => ({ refusal: "no review diff for PR #7 against main (fatal: couldn't find remote ref refs/heads/main)" });
  const { port, spawned, prompts } = diffPort({ base: "main", reviewDiff: refusing });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }), { refusal: `no reviewer for ${PR_URL}: no review diff for PR #7 against main (fatal: couldn't find remote ref refs/heads/main)` });
  assert.deepEqual([spawned, prompts()], [[], []], "no reviewer is spawned and nothing is sent");
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }), { refusal: `no reprompt for ${PR_URL}: no review diff for PR #7 against main (fatal: couldn't find remote ref refs/heads/main)` });
  assert.deepEqual(prompts(), [], "the reprompt sends nothing either");
});

test("A11-375: a review state whose view names no base is refused by the gate's own diff, before any git runs: the reviewer is never sent a list from the clone's origin/main", async () => {
  await loadReviewerGate();
  const { port, spawned, prompts } = diffPort({ base: undefined, reviewDiff: undefined });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }),
    { refusal: `no reviewer for ${PR_URL}: no review diff for PR #7: the code host gave no base branch for it, so its own diff cannot be worked out` });
  assert.deepEqual([spawned, prompts()], [[], []]);
  assert.match(refusalOf(await port.reprompt({ pr: PR_URL, head: "h1" })), /^no reprompt for .+: no review diff for PR #7: the code host gave no base branch for it/);
});

test("A11-156: a first review's prompt carries the ticket's Done-when and the post-merge rule after the gate's own words, and the reprompt does too", async () => {
  await loadReviewerGate();
  const { port, prompted } = startingPort();
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN }), { label: "reviewer-7" });
  const first = prompted();
  assert.ok(first.startsWith("Ready (not a draft) #7 at `h1`"), "the gate's words come first");
  assert.ok(first.includes(`The ticket's Done-when, as the ticket states it:\n\n${DONE_WHEN}`) && first.endsWith(POST_MERGE_RULE));
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN }), { prompted: true });
  assert.equal(prompted(), first, "the reprompt says what the first prompt did");
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }), { prompted: true });
  assert.ok(prompted().includes(NO_TICKET_LINE) && prompted().endsWith(POST_MERGE_RULE), "and with no brief it still carries the rule");
});

test("A11-156: a head whose review is posted is refused a start, but not a re-review: it claims the head again after the verdict, starts the same reviewer, and sends the re-review brief", async () => {
  await loadReviewerGate();
  const block = review("a11ign-reviewer", "CHANGES_REQUESTED", "h1", Date.now() - 30 * 60_000);
  const { port, spawned, statuses, prompted } = startingPort({ reviews: [block], statuses: [FIRST_CLAIM(), BLOCK_STATUS()] });
  const refused = await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN });
  assert.match("refusal" in refused ? refused.refusal : "", /its review at h1 is already posted/, "the first review's claim ended in the verdict");
  assert.deepEqual(spawned, []);
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, rereview: { replies: [REPLY] } }), { label: "reviewer-7" });
  assert.equal(spawned.length, 1);
  assert.match(statuses.at(-1)?.description ?? "", /^claimed by work at /, "a claim is written after the verdict");
  const words = prompted();
  assert.ok(words.startsWith("This is a re-review of #7"), words);
  assert.ok(words.includes(`- worker-bot (${PR_URL}#issuecomment-9):\n  ${REPLY.text}`) && words.includes(DONE_WHEN) && words.includes(POST_MERGE_RULE));
  assert.ok(words.includes("Review it per .agent-org/roles/reviewer.md") && words.includes("Corrects review: Review of #7 at `h1`"), "and names the standing block the approval corrects, and the role file");
  assert.ok(!words.includes("no verdict at that head"), "the gate's first-review sentence is not sent");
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
  const sent = herd.calls.find((args) => args.includes("prompt"))!.join(" ");
  assert.match(sent, /Correction to that line: this head's checks have not settled green/);
  assert.match(sent, /`deliberateRefusals`/);
});

test("a port given the heads a pool remembers is live for the head its reviewer was started for, across a restart", async () => {
  await loadReviewerGate();
  const herd = herdr(new Map([["reviewer-7", "working"]]));
  const heads = new Map([["reviewer-7", "h1"]]);
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1" })), heads });
  assert.equal(await port.live({ pr: PR_URL, head: "h1" }), true, "live for the remembered head");
  assert.equal(await port.live({ pr: PR_URL, head: "h2" }), false, "not live for a head it was not started for");
});

test("a reviewer is closed once its verdict is posted: its workspace closes, and its checkout is kept", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map([["reviewer-7", "idle"]]));
  assert.deepEqual(await made.port.close({ pr: PR_URL, head: "h1" }), { state: "closed" });
  assert.deepEqual(made.herd.calls.filter((args) => args.includes("close")), [["--session", "tickets", "workspace", "close", "w7"]]);
  assert.deepEqual(made.removed, [], "the checkout is kept for the next reviewer of the seat");
  assert.equal(made.heads.get("reviewer-7"), "h1", "the head it was started for is still remembered");
});

test("close waits for a reviewer still working: nothing closes, and it answers busy", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map([["reviewer-7", "working"]]));
  assert.deepEqual(await made.port.close({ pr: PR_URL, head: "h1" }), { state: "busy" });
  assert.equal(made.herd.calls.some((args) => args.includes("close")), false, "no workspace is closed");
});

test("close answers gone for a reviewer herdr no longer lists, and closes nothing", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map());
  assert.deepEqual(await made.port.close({ pr: PR_URL, head: "h1" }), { state: "gone" });
  assert.equal(made.herd.calls.some((args) => args.includes("close")), false);
});

test("close closes nothing for a head the seat's reviewer was not started for", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map([["reviewer-7", "idle"]]));
  const answer = await made.port.close({ pr: PR_URL, head: "h2" });
  assert.match("refusal" in answer ? answer.refusal : "", /was not started for h2/);
  assert.equal(made.herd.calls.some((args) => args.includes("close")), false, "no workspace is closed");
});

test("retire closes every workspace under the seat's label, then removes its checkout, and forgets the head", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map([["reviewer-7", "idle"]]));
  assert.deepEqual(await made.port.retire(PR_URL), { retired: true, report: null });
  assert.deepEqual(made.events, ["close", "read", "removed"], "the workspace first, then the checkout");
  assert.deepEqual(made.removed, [{ pr: 7, session: "reviewer-7", key: "" }]);
  assert.equal(made.heads.has("reviewer-7"), false, "the head is forgotten once the checkout is gone");
});

test("retire on a pull request whose seat has no workspace removes only its checkout", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map());
  assert.deepEqual(await made.port.retire(PR_URL), { retired: true, report: null });
  assert.equal(made.herd.calls.some((args) => args.includes("close")), false);
  assert.deepEqual(made.removed, [{ pr: 7, session: "reviewer-7", key: "" }]);
});

test("retire on a reviewer still working refuses, and removes nothing", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map([["reviewer-7", "working"]]));
  const answer = await made.port.retire(PR_URL);
  assert.match("refusal" in answer ? answer.refusal : "", /still working/);
  assert.deepEqual(made.removed, []);
  assert.equal(made.heads.get("reviewer-7"), "h1");
});

test("a checkout with uncommitted changes is reported, naming the seat, the head and the paths, and is removed", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map([["reviewer-7", "idle"]]), { paths: ["src/a.ts", "node_modules/x"] });
  const answer = await made.port.retire(PR_URL);
  assert.ok("retired" in answer, "the pull request is retired");
  assert.match(answer.report ?? "", /^reviewer teardown: reviewer-7 for https:\/\/github\.com\/[^ ]+\/pull\/7 at h1 had 2 uncommitted change\(s\) in .+\/reviewer-7, discarded with the checkout: src\/a\.ts, node_modules\/x$/);
  assert.equal(made.removed.length, 1, "and the checkout is removed with them");
});

test("a report of uncommitted changes names the first 20 paths and how many more there were", async () => {
  await loadReviewerGate();
  const paths = Array.from({ length: 23 }, (_, i) => `f${i}.ts`);
  const made = teardownPort(new Map([["reviewer-7", "idle"]]), { paths });
  const answer = await made.port.retire(PR_URL);
  const report = "retired" in answer ? answer.report ?? "" : "";
  assert.match(report, /had 23 uncommitted change\(s\)/);
  assert.match(report, /: f0\.ts, .*, f19\.ts and 3 more$/);
  assert.equal(report.includes("f20.ts"), false, "the paths past the twentieth are counted, not named");
});

test("a clean checkout is removed with no report", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map([["reviewer-7", "idle"]]), { paths: [] });
  assert.deepEqual(await made.port.retire(PR_URL), { retired: true, report: null });
  assert.equal(made.removed.length, 1);
});

test("a checkout whose changes cannot be read is kept, and the head is remembered for the next sweep", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map([["reviewer-7", "idle"]]), { pathsFail: true });
  const answer = await made.port.retire(PR_URL);
  assert.match("refusal" in answer ? answer.refusal : "", /could not be read, so it is kept/);
  assert.deepEqual(made.removed, [], "nothing is removed that could not be inspected");
  assert.equal(made.heads.get("reviewer-7"), "h1");
});

test("a removal that fails is a refusal, keeps the head, and reports no discard", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map([["reviewer-7", "idle"]]), { paths: ["a.ts"], removal: "could not remove /home/x/reviews/reviewer-7 (busy)" });
  const answer = await made.port.retire(PR_URL);
  assert.match("refusal" in answer ? answer.refusal : "", /could not remove .* \(busy\)/);
  assert.equal(made.heads.get("reviewer-7"), "h1", "the head is kept, so the next sweep retries");
});

test("listedPulls names the pull request of each reviewer workspace the session lists, and of no other workspace", async () => {
  await loadReviewerGate();
  const made = teardownPort(new Map([["reviewer-7", "idle"], ["NBF-1", "idle"], ["reviewer-2", "idle"]]));
  assert.deepEqual(await made.port.listedPulls(), [PR_URL]);
});

// A11-83: a reviewer that ended without its verdict on the pull request. The verdict file is found by what it says, posted again through the
// door with its token minted first, and a reviewer that ended with no file is prompted again.

test("a verdict file is found by what it says, in the checkout or one folder down, for the head it names, and the newest one wins", async () => {
  await loadReviewerGate();
  const tree = tmpDir("reviewer-tree-");
  mkdirSync(join(tree, "sub"));
  mkdirSync(join(tree, "node_modules"));
  writeFileSync(join(tree, "notes.md"), "not a verdict\n");
  writeFileSync(join(tree, "old-head.md"), `${verdictLine(H2, "convinced")}\n`);
  writeFileSync(join(tree, "node_modules", "skipped.md"), `${verdictLine(H1, "convinced")}\n`);
  writeFileSync(join(tree, "verdict-7.md"), `${verdictLine(H1, "convinced")}\n`);
  utimesSync(join(tree, "verdict-7.md"), new Date(1_000), new Date(1_000));
  writeFileSync(join(tree, "sub", "verdict.md"), `${verdictLine(H1, "not convinced")}\n`);
  assert.equal(verdictFileIn(tree, 7, H1), join(tree, "sub", "verdict.md"), "the newer of the two files for the head, one folder down");
  assert.equal(verdictFileIn(tree, 7, H2), join(tree, "old-head.md"), "a file for the head it names");
  assert.equal(verdictFileIn(tree, 8, H1), null, "none for another pull request");
  assert.equal(verdictFileIn(join(tree, "missing"), 7, H1), null, "none in a checkout that is not there");
});

test("A11-290: the copy the door keeps of a refused verdict is found where the reviewer's own file is, so the result survives the reviewer deleting its file", async () => {
  await loadReviewerGate();
  const tree = tmpDir("reviewer-refused-");
  const text = `${verdictLine(H1, "not convinced")}\n\nThe limit is still exceeded.\n`;
  writeFileSync(join(tree, "refused-verdict.md"), text);
  assert.equal(verdictFileIn(tree, 7, H1), join(tree, "refused-verdict.md"), "the reviewer deleted verdict.md; the door's copy is what is left");
});

test("a verdict file is posted again through the door: the token is minted first, and the door is given the word the file opens with", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-repost-", `${verdictLine(H1, "not convinced")}\n\nfindings\n`);
  const doorCalls: { file: string; args: string[]; env: Record<string, string> }[] = [];
  const made = verdictPort(tree, { door: async (path, args, env) => { doorCalls.push({ file: path, args, env }); } });
  assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { posted: true });
  assert.deepEqual(made.order, [`mint ${tree}`, "door"], "the token is minted before the door posts");
  assert.deepEqual(doorCalls.map((call) => call.args), [["7", "not-convinced", file]]);
  assert.equal(doorCalls[0].env.A11Y_REVIEWER_SESSION, "reviewer-7", "the door posts with the reviewer's own identity");
  assert.equal(doorCalls[0].env.A11Y_APP_TOKEN_DIR, join(tree, "node_modules", ".cache", "app-tokens"), "from the token directory the reviewer reads");
});

test("a repost names the pull request's repository to the door for a seat that is not cloned-only, so a declaration it cannot read does not leave the repository unknown (A11-485)", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-repost-repo-", `${verdictLine(H1, "convinced")}\n\nbody\n`);
  const doorCalls: Record<string, string>[] = [];
  const made = verdictPort(tree, { door: async (_path, _args, env) => { doorCalls.push(env); } });
  assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { posted: true });
  assert.equal(doorCalls[0].GH_REPO, REPO, "the door posts to the repository the pull request's URL names");
});

test("a token that will not mint stops the repost before the door runs, and its reason is the refusal, which a later attempt may cure", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-mint-", `${verdictLine(H1, "convinced")}\n\nbody\n`);
  const doorCalls: string[][] = [];
  const made = verdictPort(tree, { mint: async () => "the reviewer's app token could not be minted: no key", door: async (_path, args) => { doorCalls.push(args); } });
  assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { refusal: "the reviewer's app token could not be minted: no key", final: false });
  assert.deepEqual(doorCalls, [], "the door is not run without a token");
});

test("a door refusal is said with the door's own last line: a refusal a repost would repeat is final, and one for the token is not", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-refused-", `${verdictLine(H1, "convinced")}\n\nbody\n`);
  for (const [status, reason, final] of [
    [5, "The head moved since you reviewed it: your verdict names a1a1a1a1.", true],
    [3, "#7 already has a review at an equal patch: APPROVED", true],
    [6, "the reviewer App token could not be minted: no key", false],
  ] as const) {
    const made = verdictPort(tree, { door: async () => { throw Object.assign(new Error("door"), { status, stderr: `pr-review-verdict: NOT POSTED. ${reason}\n` }); } });
    assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { refusal: reason, final }, `door exit ${status}`);
  }
});

test("a verdict file that names another head, or no verdict, is not posted", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-wrong-", `${verdictLine(H2, "convinced")}\n\nbody\n`);
  const made = verdictPort(tree);
  assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { refusal: `the verdict file ${file} does not open with a verdict for ${H1.slice(0, 8)}`, final: true });
  assert.deepEqual(made.order, [], "nothing is minted or posted");
});

