/**
 * Split out of `plugins/atomic-reviewer/port.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpDir } from "../../src/lib/tmp-fixture.ts";
import { INSIDE } from "../../src/review-trust.ts";
import { cloneKeys } from "../../src/derived-name.ts";
import { loadReviewerGate } from "../../src/ticket-mode/reviewer-port.ts";
import { homeProjectDeclaration } from "../../src/project-config.ts";
import { HOST_CONFIG_ENV, hostConfigPath } from "../../src/host-config.ts";
import {
  closingWords, DECISION_RULE, POST_MERGE_RULE, RATCHET_RULE, unrequiredRedWords,
} from "./prompt.ts";
import { clonedSeatOf } from "./port.ts";

import {
  BLOCK_STATUS, DONE_WHEN, FIRST_CLAIM, H1, H2, OWNER, PLUGIN_URL, PR_URL, REPLY,
  assertNamesDeclarationAndClones, at, atomicReviewerPort, claiming, clonedPort, ghFor, herdr,
  refusalOf, review, startingPort, trustingPort, verdictFileIn, verdictLine, verdictPort,
  verdictTree,
} from "./port.test.support.ts";

test("settled reads the reviewer for its head: working while its agent works, still working on one idle read or an unknown one, and gone when herdr lists none for the head", async () => {
  await loadReviewerGate();
  const status = new Map([["reviewer-7", "working"]]);
  const made = verdictPort(tmpDir("reviewer-settled-"), { status });
  const ref = { pr: PR_URL, head: "h1" };
  assert.equal(await made.port.settled(ref), "working");
  status.set("reviewer-7", "idle");
  assert.equal(await made.port.settled(ref), "working", "A11-519: one idle read may be a pause in a turn; settled.test.ts drives the clock to the end of one");
  status.set("reviewer-7", "unknown");
  assert.equal(await made.port.settled(ref), "working", "nor is an unknown read: `unknown` alone is never ended");
  status.delete("reviewer-7");
  assert.equal(await made.port.settled(ref), "gone");
  assert.equal(await made.port.settled({ pr: PR_URL, head: H2 }), "gone", "and for a head it was not started for");
});

test("reprompt sends the gate's verdict prompt to the seat's agent again, naming the head", async () => {
  await loadReviewerGate();
  const made = verdictPort(tmpDir("reviewer-prompt-"));
  assert.deepEqual(await made.port.reprompt({ pr: PR_URL, head: "h1" }), { prompted: true });
  const prompt = made.herd.calls.find((args) => args.includes("prompt"))!;
  assert.deepEqual(prompt.slice(0, 5), ["--session", "tickets", "agent", "prompt", "reviewer-7"]);
  assert.ok(prompt[5].includes("`h1`"), "the prompt names the head it is for");
});

test("the atomic reviewer starts a reviewer for a repository the host clones and the project does not declare, in its clone, naming its repository", async () => {
  await loadReviewerGate();
  const made = clonedPort(new Map());
  assert.deepEqual(await made.port.start({ pr: PLUGIN_URL, head: "h1" }), { label: "reviewer-plugin-7" });
  assert.deepEqual(made.checkouts, [{ pr: 7, session: "reviewer-plugin-7", trust: INSIDE, repoRoot: "/repos/plugin" }], "the checkout is made in the clone");
  assert.deepEqual(made.spawned[0].env, { GH_REPO: `${OWNER}/plugin`, [HOST_CONFIG_ENV]: hostConfigPath(), ATOMAUT_INSTANCE: "work" }, "the reviewer's door posts to the clone's repository");
  const prompt = made.herd.calls.find((args) => args.includes("prompt"))!;
  assert.equal(prompt[4], "reviewer-plugin-7", "the gate's prompt goes to the clone's seat");
});

test("a cloned-only reviewer is live for its head, is listed by its pull request, and is retired from its clone", async () => {
  await loadReviewerGate();
  const removed: object[] = [];
  const herd = herdr(new Map([["reviewer-plugin-7", "idle"], ["reviewer-foo-3", "idle"]]));
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1" })), clones: { plugin: "/repos/plugin" },
    heads: new Map([["reviewer-plugin-7", "h1"]]), exists: () => false,
    removeCheckout: async (args) => { removed.push(args); return null; } });
  assert.equal(await port.live({ pr: PLUGIN_URL, head: "h1" }), true, "live for the head it was started for");
  assert.deepEqual(await port.listedPulls(), [PLUGIN_URL], "the sweep finds the clone's pull request, and no reviewer of a repository neither declared nor cloned");
  assert.deepEqual(await port.retire(PLUGIN_URL), { retired: true, report: null });
  assert.deepEqual(removed, [{ pr: 7, session: "reviewer-plugin-7", key: "plugin", repoRoot: "/repos/plugin" }], "the checkout is removed from the clone under its own ref");
});

test("a verdict of a cloned-only reviewer is posted through the door with its repository in the environment", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-clone-repost-", `${verdictLine(H1, "convinced")}\n\nbody\n`);
  const doorCalls: { args: string[]; env: Record<string, string> }[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herdr(new Map()).run, ...claiming(ghFor({ head: "h1" })), clones: { plugin: "/repos/plugin" },
    checkoutOf: () => tree, mint: async () => null, door: async (_path, args, env) => { doorCalls.push({ args, env }); } });
  assert.deepEqual(await port.repostVerdict({ pr: PLUGIN_URL, head: H1 }, file), { posted: true });
  assert.deepEqual(doorCalls.map((call) => call.args), [["7", "convinced", file]]);
  assert.equal(doorCalls[0].env.GH_REPO, `${OWNER}/plugin`, "the door posts to the clone's pull request, not the primary's pull request of the same number");
});

test("a repository neither declared nor cloned, or cloned under another owner, is refused, and the refusal names the project's declaration and the host's clones", async () => {
  await loadReviewerGate();
  const made = clonedPort(new Map());
  for (const pr of [`https://github.com/someone-else/plugin/pull/7`, `https://github.com/${OWNER}/not-cloned/pull/7`]) assertNamesDeclarationAndClones(refusalOf(await made.port.start({ pr, head: "h1" })), pr);
  assert.deepEqual(made.checkouts, [], "nothing is checked out for a refused repository");
});

test("A11-259: a clone whose name is not a reviewer key as it stands gets one made from it, and its checkout is made in the clone", async () => {
  await loadReviewerGate();
  const made = clonedPort(new Map(), { Foo: "/repos/Foo" });
  assert.deepEqual(await made.port.start({ pr: `https://github.com/${OWNER}/Foo/pull/7`, head: "h1" }), { label: "reviewer-foo-7" });
  assert.deepEqual(made.checkouts, [{ pr: 7, session: "reviewer-foo-7", trust: INSIDE, repoRoot: "/repos/Foo" }]);
  assert.equal((made.spawned[0].env as Record<string, string>).GH_REPO, `${OWNER}/Foo`, "the door posts to the repository by its real name");
});

test("a declared repository whose name is also a clone keeps its declared key, with no clone as its checkout and only the instance added to its environment", async () => {
  await loadReviewerGate();
  const declared = homeProjectDeclaration().code.find((code) => code.key !== "")!;
  const made = clonedPort(new Map(), { [declared.key]: "/repos/elsewhere" });
  assert.deepEqual(await made.port.start({ pr: `https://github.com/${declared.repo}/pull/7`, head: "h1" }), { label: `reviewer-${declared.key}-7` });
  assert.equal("repoRoot" in made.checkouts[0], false, "the gate takes the declared clone, as it does now");
  assert.deepEqual(made.spawned[0].env, { ATOMAUT_INSTANCE: "work" }, "the spawn names this instance for the door's claim, and no repository, as it did not before");
});

test("clonedSeatOf takes a clone only of the primary's owner, gives it the key `cloneKeys` made, and refuses a clone named as a declared key, which is that repository's checkout", () => {
  const clones = { plugin: "/repos/plugin", ".github": "/repos/github", github: "/repos/github-clone" };
  const codes = [{ key: "", repo: `${OWNER}/${OWNER}` }, { key: "github", repo: `${OWNER}/.github` }];
  const keys = cloneKeys(clones, codes.map((code) => code.key));
  const seat = (repo: string, over: Partial<{ clones: Record<string, string> }> = {}) => clonedSeatOf(repo, { owner: OWNER, clones, codes, keys, ...over });
  assert.deepEqual(seat(`${OWNER}/plugin`), { key: "plugin", clone: "/repos/plugin" });
  assert.equal(seat("someone-else/plugin"), null, "another owner's repository is no clone of this org's");
  assert.equal(seat(`${OWNER}/not-cloned`), null, "a repository the host does not clone is no seat");
  assert.match((seat(`${OWNER}/.github`) as { key: string }).key, /^github-h[0-9a-f]{7}$/, "the declared `github` keeps its own key, so the clone named `.github` is told apart by a hash");
  assert.ok(refusalOf(seat(`${OWNER}/github`)).includes(`declares \`github\` as the key of ${OWNER}/.github`), "the clone named as a declared key would take that key's seat");
});

test("A11-175: the started prompt names the unrequired red checks the code host reports, and the reprompt and a re-review do too; a head with none says nothing of them", async () => {
  await loadReviewerGate();
  const red = ["checks (cross-repo)"];
  const { port, prompted } = startingPort({ unrequiredRed: red });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN }), { label: "reviewer-7" }, "its required checks are settled green, so it starts");
  assert.ok(prompted().includes(unrequiredRedWords(red)) && prompted().endsWith(POST_MERGE_RULE), "the first review is told which checks were left red");
  assert.deepEqual(await port.reprompt({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN }), { prompted: true });
  assert.ok(prompted().includes(unrequiredRedWords(red)), "and so is the reprompt");
  const block = review("a11ign-reviewer", "CHANGES_REQUESTED", "h1", Date.now() - 30 * 60_000);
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
  assert.ok(first.includes(`The ticket's Done-when, for the last step (step 9 of 9), as the ticket states it:\n\n${DONE_WHEN}`) && first.endsWith(POST_MERGE_RULE));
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
  const block = review("a11ign-reviewer", "CHANGES_REQUESTED", "h1", Date.now() - 30 * 60_000);
  const again = startingPort({ reviews: [block], statuses: [FIRST_CLAIM(), BLOCK_STATUS()] });
  assert.deepEqual(await again.port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, decisions, rereview: { replies: [REPLY] } }), { label: "reviewer-7" });
  assert.ok(again.prompted().startsWith("This is a re-review of #7") && again.prompted().includes(decisions) && again.prompted().includes(DECISION_RULE), "the re-review carries them too");
});

test("A11-274: the word that names the ticket reaches the prompt a reviewer is started with and the re-review's", async () => {
  await loadReviewerGate();
  const closing = { key: "A11-253", word: "refs", open: ["https://github.com/a11ign/one/pull/4"], merged: [] } as const;
  const { port, prompted } = startingPort();
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, closing }), { label: "reviewer-7" });
  assert.ok(prompted().includes(closingWords(closing)), "the first review");
  const block = review("a11ign-reviewer", "CHANGES_REQUESTED", "h1", Date.now() - 30 * 60_000);
  const again = startingPort({ reviews: [block], statuses: [FIRST_CLAIM(), BLOCK_STATUS()] });
  assert.deepEqual(await again.port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, closing, rereview: { replies: [REPLY] } }), { label: "reviewer-7" });
  assert.ok(again.prompted().startsWith("This is a re-review of #7") && again.prompted().includes(closingWords(closing)), "the re-review carries it too");
});

test("A11-235: a re-review brief whose description changed reaches the prompt with the changed lines, with or without a reply", async () => {
  await loadReviewerGate();
  const block = review("a11ign-reviewer", "CHANGES_REQUESTED", "h1", Date.now() - 30 * 60_000);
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

test("A11-221: an untrusted host repository is trusted before the reviewer launches: the checkout's clone root is trusted before the claim is written and before the spawn", async () => {
  await loadReviewerGate();
  const made = trustingPort({ answer: (root) => ({ kind: "added", root, file: "/home/me/.codex/config.toml" }) });
  assert.deepEqual(await made.port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  assert.deepEqual(made.asked, ["/work/pr-7"], "the clone root is found from the checkout");
  assert.deepEqual(made.events, ["trust /repos/alpha (0 claim statuses)", "spawn (1 claim statuses)"]);
  assert.deepEqual(made.logged, [`codex now trusts /repos/alpha: the reviewer of ${PR_URL} starts in it`]);
});

test("A11-221: a repository Codex already has an entry for starts silently, as does a root the host file does not name and a checkout with no clone root", async () => {
  await loadReviewerGate();
  const present = trustingPort({ answer: (root) => ({ kind: "present", root, file: "/c", level: "untrusted" }) });
  assert.deepEqual(await present.port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  const outside = trustingPort({ answer: (root) => ({ kind: "not-host", root, reason: "not named" }) });
  assert.deepEqual(await outside.port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  const rootless = trustingPort({ root: null, answer: () => { throw new Error("nothing to trust"); } });
  assert.deepEqual(await rootless.port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  assert.deepEqual([present.logged, outside.logged, rootless.logged], [[], [], []]);
});

test("A11-221: a Codex config that cannot be used refuses the start, naming the file, and no claim is written, no reviewer spawned, no prompt sent", async () => {
  await loadReviewerGate();
  const made = trustingPort({ answer: () => ({ kind: "refused", file: "/home/me/.codex/config.toml", reason: "/home/me/.codex/config.toml does not parse as TOML" }) });
  const started = await made.port.start({ pr: PR_URL, head: "h1" });
  assert.equal("refusal" in started ? started.refusal : "", `no reviewer for ${PR_URL}: /home/me/.codex/config.toml does not parse as TOML`);
  assert.deepEqual(made.events, ["trust /repos/alpha (0 claim statuses)"]);
  assert.deepEqual(made.statuses(), [], "no claim is written");
  assert.equal(made.herd.calls.some((args) => args.includes("prompt")), false);
});

test("HEY-82: a `needs a decision` verdict file is found and posted again with the door's word `needs-decision`", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-asks-", `${verdictLine(H1, "needs a decision")}\n\nReading 1 and Reading 2\n`);
  assert.equal(verdictFileIn(tree, 7, H1), file);
  const doorCalls: string[][] = [];
  const made = verdictPort(tree, { door: async (_path, args) => { doorCalls.push(args); } });
  assert.deepEqual(await made.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { posted: true });
  assert.deepEqual(doorCalls, [["7", "needs-decision", file]]);
});

test("HEY-82: a re-review of a head the reviewer asked a decision on is prompted as one, not as a re-review of a block", async () => {
  await loadReviewerGate();
  const asked = review("a11ign-reviewer", "COMMENTED", "h1", Date.now() - 30 * 60_000);
  const { port, prompted } = startingPort({ reviews: [asked], statuses: [FIRST_CLAIM(), { ...BLOCK_STATUS(), description: `needs-decision by work at ${at(Date.now() - 30 * 60_000)}` }] });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: null, rereview: { replies: [REPLY], askedDecision: true } }), { label: "reviewer-7" });
  assert.ok(prompted().includes("since your `needs a decision` review"), prompted());
});

test("HEY-146: a fresh reviewer started for a rebased head with the answer to a block at its earlier commit is told to name that commit", async () => {
  await loadReviewerGate();
  const block = { ...review("a11ign-reviewer", "CHANGES_REQUESTED", "h0", Date.now() - 30 * 60_000), body: "**Review of #7 at `h0`, by a11ign-reviewer: not convinced (CI run 1)**\n\nThe limit is exceeded.\n" };
  const { port, prompted } = startingPort({ reviews: [block], statuses: [FIRST_CLAIM()] });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, rereview: { replies: [REPLY] } }), { label: "reviewer-7" });
  const words = prompted();
  assert.ok(words.startsWith("This is a re-review of #7"), words);
  assert.ok(words.includes("Corrects review: Review of #7 at `h0`"), words);
  assert.ok(!words.includes("Corrects review: Review of #7 at `h1`"), "the head's commit is not the block's");
});

test("HEY-146: a newer verdict-shaped block of another account is not the block a rebased head's re-review names", async () => {
  await loadReviewerGate();
  const opened = (login: string, commit: string, minutes: number) => ({ ...review(login, "CHANGES_REQUESTED", commit, Date.now() - minutes * 60_000), body: `**Review of #7 at \`${commit}\`, by ${login}: not convinced (CI run 1)**\n\nA reason.\n` });
  const { port, prompted } = startingPort({ reviews: [opened("a11ign-reviewer", "h0", 30), opened("someone-else", "h9", 5)], statuses: [FIRST_CLAIM()] });
  assert.deepEqual(await port.start({ pr: PR_URL, head: "h1" }, { doneWhen: DONE_WHEN, rereview: { replies: [REPLY] } }), { label: "reviewer-7" });
  const words = prompted();
  assert.ok(words.includes("Corrects review: Review of #7 at `h0`"), words);
  assert.ok(!words.includes("Review of #7 at `h9`"), "the other account's block is not named");
});

for (const [name, view, expected] of [
  ["passes the reported head and its branch to the checkout", { headRefName: "feat/x" }, { head: "h1", branch: "feat/x" }],
  ["passes no expected head to the checkout when the view names no branch", {}, undefined],
] as const) {
  test(`HEY-262: the start ${name}`, async () => {
    await loadReviewerGate();
    const asked: unknown[] = [];
    const { codeHost } = ghFor({ head: "h1" });
    const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herdr(new Map()).run, mint: async () => null,
      codeHost: { ...codeHost, peekReviewState: (url) => { const state = codeHost.peekReviewState!(url); return state === null ? null : { ...state, view: { ...state.view, ...view } }; } },
      spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }),
      checkout: async (options) => { asked.push(options.expected); return { path: "/work/pr-7", head: "h1" }; } });
    await port.start({ pr: PR_URL, head: "h1" });
    assert.deepEqual(asked, [expected]);
  });
}
