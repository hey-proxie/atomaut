import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../src/lib/present.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { CI_COST_RULE } from "../ci-rule.ts";
import { DECLARED_GAP_RULE } from "../declared-gap-rule.ts";
import { MEMORY_RULE } from "../prompt.ts";
import { IMPOSSIBLE_BEFORE_MERGE_RULE, POST_MERGE_RULE } from "../prompt/after-merge-rules.ts";
import { BLOCKED_RULE, INSTALL_LINE_RULE } from "../prompt/checkout-rules.ts";
import { NO_TICKET_LINE } from "../prompt/contract.ts";
import { DECISION_RULE } from "../prompt/decisions.ts";
import { reviewDiffRule, reviewDiffWords } from "../prompt/own-diff.ts";
import { RATCHET_RULE } from "../prompt/plan-step.ts";
import { unrequiredRedWords } from "../prompt/red-checks.ts";
import { closingWords } from "../prompt/ticket-naming.ts";
import { EQUAL_PATCH_RULE, SEND_BACK_RULE } from "../prompt/verdict-rules.ts";
import { answeredReviewDiff } from "../review-diff.test.support.ts";
import { SEARCH_RULE } from "../search-rule.ts";
import { TESTS_KEPT_RULE } from "../tests-kept-rule.ts";
import { WHOLE_CHECK_RULE } from "../whole-check-rule.ts";
import type { Seams } from "./port-context.types.ts";
import { at, atomicReviewerPort, BLOCK_STATUS, claiming, DONE_WHEN, FIRST_CLAIM, ghFor, herdr, PR_URL, refusalOf, REPLY, review, startingPort } from "./port-fixture.ts";
import type { DiffPortOptions, PackageNote } from "./start-prompt.types.ts";

/** Where the words that say how to post begin (HEY-443): they end every order, and `posting-order-sent.test.ts` holds them. */
const POSTING = "\n\nPosting your verdict.";

test("the reviewer is asked the gate's own verdict prompt for the pull request and its head, which names the reviewer role file", async () => {
  await loadReviewerGate();
  const herd = herdr(new Map());
  const diff = answeredReviewDiff();
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1", base: "main" })),
    spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }),
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }), reviewDiff: diff.reviewDiff });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  const prompt = present(herd.calls.find((arguments_) => arguments_.includes("prompt")), "the herdr call that asks the reviewer");
  const GATE_WORDS = "Ready (not a draft) #7 at `h1` has settled green checks and no verdict at that head. Review it per .agent-org/roles/reviewer.md and post the verdict as it says.";
  const DIFF_WORDS = reviewDiffWords({ base: "main", baseTip: "ba5e7140", mergeBase: "3e26eba5", head: "h1", files: ["src/a.ts"] });
  assert.equal(present(prompt.at(-1), "the prompt text the reviewer was given").split(POSTING)[0], `${GATE_WORDS}\n\n${DIFF_WORDS}\n\n${NO_TICKET_LINE}\n\n${CI_COST_RULE}\n\n${EQUAL_PATCH_RULE}\n\n${SEARCH_RULE}\n\n${WHOLE_CHECK_RULE}\n\n${MEMORY_RULE}\n\n${INSTALL_LINE_RULE}\n\n${BLOCKED_RULE}\n\n${DECLARED_GAP_RULE}\n\n${TESTS_KEPT_RULE}\n\n${IMPOSSIBLE_BEFORE_MERGE_RULE}\n\n${SEND_BACK_RULE}\n\n${POST_MERGE_RULE}`,
    "the gate's own words, the pull request's own diff (A11-375), then (A11-156) what a start with no brief tells the reviewer");
});

async function promptFor(note: PackageNote, brief?: Parameters<ReturnType<typeof atomicReviewerPort>["start"]>[1]): Promise<string> {
  const herd = herdr(new Map());
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1", base: "main" })),
    spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }),
    checkout: async () => ({ path: "/work/pr-7", head: "h1", ...note }), reviewDiff: answeredReviewDiff().reviewDiff });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, brief), { label: "reviewer-7" });
  return present(present(herd.calls.find((arguments_) => arguments_.includes("prompt")), "the herdr call that asks the reviewer").at(-1), "the prompt text sent with the brief");
}

test("HEY-275: what the board says of a checkout's packages is in the first review's prompt and the re-review's, and without it each prompt is what it was", async () => {
  await loadReviewerGate();
  const NOTE = "They are linked from the host's clone.";
  const said = `About the packages of this checkout: ${NOTE}\n\n`;
  for (const brief of [undefined, { doneWhen: null, rereview: { replies: [] } }]) {
    const withNote = await promptFor({ note: NOTE }, brief);
    assert.deepEqual([withNote.split(said).length, withNote.replace(said, "")], [2, await promptFor({}, brief)]);
  }
});

/** A port over a green pull request into `base` (none when undefined), whose diff is `reviewDiff`, the herdr it prompts and what it spawned: the start and reprompt the A11-375 tests drive. */
function diffPort({ base, reviewDiff }: DiffPortOptions) {
  const herd = herdr(new Map());
  const spawned: string[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1", ...(base !== undefined && { base }) })),
    spawn: async (order) => { spawned.push(order.session); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }), reviewDiff });
  const prompts = (): string[] => herd.calls.filter((arguments_) => arguments_.includes("prompt")).map((arguments_) => present(arguments_.at(-1), "the prompt text of each herdr call"));
  return { port, spawned, prompts };
}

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

const refusing: Seams["reviewDiff"] = async () => ({ refusal: "no review diff for PR #7 against main (fatal: couldn't find remote ref refs/heads/main)" });

test("A11-375: a diff that cannot be worked out starts no reviewer and sends no prompt, at the start and at a reprompt, with its reason", async () => {
  await loadReviewerGate();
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
  assert.ok(first.includes(`The ticket's Done-when, as the ticket states it:\n\n${DONE_WHEN}`) && first.split(POSTING)[0].endsWith(POST_MERGE_RULE));
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN }), { prompted: true });
  assert.equal(prompted(), first, "the reprompt says what the first prompt did");
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }), { prompted: true });
  assert.ok(prompted().includes(NO_TICKET_LINE) && prompted().split(POSTING)[0].endsWith(POST_MERGE_RULE), "and with no brief it still carries the rule");
});

test("A11-156: a head whose review is posted is refused a start, but not a re-review: it claims the head again after the verdict, starts the same reviewer, and sends the re-review brief", async () => {
  await loadReviewerGate();
  const block = review({ login: "a11ign-reviewer", state: "CHANGES_REQUESTED", commit: "h1", ms: Date.now() - 30 * 60_000 });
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

test("A11-175: the started prompt names the unrequired red checks the code host reports, and the reprompt and a re-review do too; a head with none says nothing of them", async () => {
  await loadReviewerGate();
  const red = ["checks (cross-repo)"];
  const { port, prompted } = startingPort({ unrequiredRed: red });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN }), { label: "reviewer-7" }, "its required checks are settled green, so it starts");
  assert.ok(prompted().includes(unrequiredRedWords(red)) && prompted().split(POSTING)[0].endsWith(POST_MERGE_RULE), "the first review is told which checks were left red");
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN }), { prompted: true });
  assert.ok(prompted().includes(unrequiredRedWords(red)), "and so is the reprompt");
  const block = review({ login: "a11ign-reviewer", state: "CHANGES_REQUESTED", commit: "h1", ms: Date.now() - 30 * 60_000 });
  const again = startingPort({ reviews: [block], statuses: [FIRST_CLAIM(), BLOCK_STATUS()], unrequiredRed: red });
  assert.deepEqual(await again.port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, rereview: { replies: [REPLY] } }), { label: "reviewer-7" });
  assert.ok(again.prompted().startsWith("This is a re-review of #7") && again.prompted().includes(unrequiredRedWords(red)), "a re-review is told too");
  const plain = startingPort();
  await plain.port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN });
  assert.ok(!plain.prompted().includes("not required"), "a head with no red check that is left out says nothing of them");
});

test("A11-175: a brief that names the plan step a pull request finishes reaches the prompt in a first review and a reprompt", async () => {
  await loadReviewerGate();
  const { port, prompted } = startingPort();
  const brief = { doneWhen: DONE_WHEN, step: { step: 3, of: 9, section: "### Step 3 of 9: Reviews\n\nMove the calls." } };
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, brief), { label: "reviewer-7" });
  const first = prompted();
  assert.ok(first.includes("This pull request is step 3 of 9 of its ticket's plan") && first.includes("Move the calls.") && first.includes(RATCHET_RULE));
  assert.ok(first.includes(`The ticket's Done-when, for the last step (step 9 of 9), as the ticket states it:\n\n${DONE_WHEN}`) && first.split(POSTING)[0].endsWith(POST_MERGE_RULE));
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }, brief), { prompted: true });
  assert.equal(prompted(), first, "the reprompt says what the first prompt did");
});

test("A11-213: the ticket's decisions in the brief reach the prompt a reviewer is started with, the one a reprompt sends, and the re-review's", async () => {
  await loadReviewerGate();
  const decisions = "This step widens the policy's permissions by the chairman's decision on 2026-10-24.";
  const { port, prompted } = startingPort();
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, decisions }), { label: "reviewer-7" });
  const first = prompted();
  assert.ok(first.includes(`The ticket's explicit decisions, as the ticket states them:\n\n${decisions}`) && first.includes(DECISION_RULE), first);
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, decisions }), { prompted: true });
  assert.equal(prompted(), first, "the reprompt says what the first prompt did");
  const block = review({ login: "a11ign-reviewer", state: "CHANGES_REQUESTED", commit: "h1", ms: Date.now() - 30 * 60_000 });
  const again = startingPort({ reviews: [block], statuses: [FIRST_CLAIM(), BLOCK_STATUS()] });
  assert.deepEqual(await again.port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, decisions, rereview: { replies: [REPLY] } }), { label: "reviewer-7" });
  assert.ok(again.prompted().startsWith("This is a re-review of #7") && again.prompted().includes(decisions) && again.prompted().includes(DECISION_RULE), "the re-review carries them too");
});

test("HEY-638: the project's guidance reaches the prompt a reviewer is started with and the re-review's", async () => {
  await loadReviewerGate();
  const guidance = "## Project guidance\n\nKeep it plain.";
  const { port, prompted } = startingPort();
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, guidance }), { label: "reviewer-7" });
  assert.ok(prompted().includes(guidance), prompted());
  const block = review({ login: "a11ign-reviewer", state: "CHANGES_REQUESTED", commit: "h1", ms: Date.now() - 30 * 60_000 });
  const again = startingPort({ reviews: [block], statuses: [FIRST_CLAIM(), BLOCK_STATUS()] });
  assert.deepEqual(await again.port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, guidance, rereview: { replies: [REPLY] } }), { label: "reviewer-7" });
  assert.ok(again.prompted().startsWith("This is a re-review of #7") && again.prompted().includes(guidance), again.prompted());
});

test("A11-274: the word that names the ticket reaches the prompt a reviewer is started with and the re-review's", async () => {
  await loadReviewerGate();
  const closing = { key: "A11-253", word: "refs", open: ["https://github.com/a11ign/one/pull/4"], merged: [] } as const;
  const { port, prompted } = startingPort();
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, closing }), { label: "reviewer-7" });
  assert.ok(prompted().includes(closingWords(closing)), "the first review");
  const block = review({ login: "a11ign-reviewer", state: "CHANGES_REQUESTED", commit: "h1", ms: Date.now() - 30 * 60_000 });
  const again = startingPort({ reviews: [block], statuses: [FIRST_CLAIM(), BLOCK_STATUS()] });
  assert.deepEqual(await again.port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, closing, rereview: { replies: [REPLY] } }), { label: "reviewer-7" });
  assert.ok(again.prompted().startsWith("This is a re-review of #7") && again.prompted().includes(closingWords(closing)), "the re-review carries it too");
});

test("A11-235: a re-review brief whose description changed reaches the prompt with the changed lines, with or without a reply", async () => {
  await loadReviewerGate();
  const block = review({ login: "a11ign-reviewer", state: "CHANGES_REQUESTED", commit: "h1", ms: Date.now() - 30 * 60_000 });
  const body = [{ kind: "removed", text: "Outside-Region: none" }, { kind: "added", text: "Outside-Region: src/a.ts — the reason" }] as const;
  const only = startingPort({ reviews: [block], statuses: [FIRST_CLAIM(), BLOCK_STATUS()] });
  assert.deepEqual(await only.port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, rereview: { replies: [], body } }), { label: "reviewer-7" });
  const words = only.prompted();
  assert.ok(words.startsWith("This is a re-review of #7") && words.includes("- Outside-Region: none\n+ Outside-Region: src/a.ts — the reason"), words);
  assert.ok(!words.includes("The replies posted since that review"), "and no replies are listed when there are none");
  const both = startingPort({ reviews: [block], statuses: [FIRST_CLAIM(), BLOCK_STATUS()] });
  await both.port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, rereview: { replies: [REPLY], body } });
  assert.ok(both.prompted().includes("+ Outside-Region: src/a.ts — the reason") && both.prompted().includes(`- worker-bot (${PR_URL}#issuecomment-9):`), "a description edit and a reply are both quoted");
});

test("HEY-82: a re-review of a head the reviewer asked a decision on is prompted as one, not as a re-review of a block", async () => {
  await loadReviewerGate();
  const asked = review({ login: "a11ign-reviewer", state: "COMMENTED", commit: "h1", ms: Date.now() - 30 * 60_000 });
  const { port, prompted } = startingPort({ reviews: [asked], statuses: [FIRST_CLAIM(), { ...BLOCK_STATUS(), description: `needs-decision by work at ${at(Date.now() - 30 * 60_000)}` }] });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: null, rereview: { replies: [REPLY], askedDecision: true } }), { label: "reviewer-7" });
  assert.ok(prompted().includes("since your `needs a decision` review"), prompted());
});

test("HEY-146: a fresh reviewer started for a rebased head with the answer to a block at its earlier commit is told to name that commit", async () => {
  await loadReviewerGate();
  const block = { ...review({ login: "a11ign-reviewer", state: "CHANGES_REQUESTED", commit: "h0", ms: Date.now() - 30 * 60_000 }), body: "**Review of #7 at `h0`, by a11ign-reviewer: not convinced (CI run 1)**\n\nThe limit is exceeded.\n" };
  const { port, prompted } = startingPort({ reviews: [block], statuses: [FIRST_CLAIM()] });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, rereview: { replies: [REPLY] } }), { label: "reviewer-7" });
  const words = prompted();
  assert.ok(words.startsWith("This is a re-review of #7"), words);
  assert.ok(words.includes("Corrects review: Review of #7 at `h0`"), words);
  assert.ok(!words.includes("Corrects review: Review of #7 at `h1`"), "the head's commit is not the block's");
});

function opened(login: string, commit: string, minutes: number) {
  return { ...review({ login, state: "CHANGES_REQUESTED", commit, ms: Date.now() - minutes * 60_000 }), body: `**Review of #7 at \`${commit}\`, by ${login}: not convinced (CI run 1)**\n\nA reason.\n` };
}

test("HEY-146: a newer verdict-shaped block of another account is not the block a rebased head's re-review names", async () => {
  await loadReviewerGate();
  const { port, prompted } = startingPort({ reviews: [opened("a11ign-reviewer", "h0", 30), opened("someone-else", "h9", 5)], statuses: [FIRST_CLAIM()] });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, rereview: { replies: [REPLY] } }), { label: "reviewer-7" });
  const words = prompted();
  assert.ok(words.includes("Corrects review: Review of #7 at `h0`"), words);
  assert.ok(!words.includes("Review of #7 at `h9`"), "the other account's block is not named");
});
