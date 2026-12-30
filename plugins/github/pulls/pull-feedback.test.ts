import assert from "node:assert/strict";
import { test } from "node:test";

import type { AuthorSpec, RepositoryFlags, RollupPageSpec } from "./pull-feedback.types.ts";
import { readOwnLogin } from "./pull-feedback/own-login.ts";
import { pullOf } from "./pull-feedback/pull-address.ts";
import { answering, approvedAt, armedFeedback, at, behindOf, blockedOf, bodyOf, cancelledRequiredOf, check, checkRunAt, failedJobRun, feedbackOfFiles, feedbackOfPull, feedbackWith, forkFeedback, gateRun, inProgress, jobCheck, jobPage, jobUrl, lastEditedFeedback, linkedRun, mergeableOf, ms, page, paged, pendingOf, pendingRun, pullWith, readPullFeedback, review, reviewAtHead, reviewDecisionOf, RUN_URL, URL, verdictFeedback } from "./pull-feedback-fixture.ts";
import { MAX_FILE_PAGES } from "./pull-snapshot/queries.ts";
import { snapshotsHolding, snapshotsOf } from "./pull-snapshot-fixture.ts";

test("the newest review, conversation comment or inline comment by anyone but the workers' account is the feedback, its authors newest first", async () => {
  const { run } = answering(pullWith({
    reviews: [
      { state: "CHANGES_REQUESTED", submittedAt: at(5), author: { login: "a11ign-reviewer" } },
      { state: "APPROVED", submittedAt: at(40), author: { login: "alice" } },
      { state: "COMMENTED", submittedAt: at(50), author: { login: "worker-bot" } },
    ],
    comments: [{ createdAt: at(10), author: { login: "bob" } }, { createdAt: at(55), author: { login: "worker-bot" } }],
    threads: [{ createdAt: at(20), author: { login: "carol" } }],
  }));
  const read = await readPullFeedback(URL, "worker-bot", { snapshots: run });
  assert.deepEqual(read, { state: "open", feedbackAt: ms(20), authors: ["carol", "bob", "a11ign-reviewer"], failing: [], failures: [], failedAt: null, conflicting: false, behind: false, mergeable: true, head: null, approvedAtHead: false, base: "main", files: [], filesComplete: true,
    verdictAtHead: "none", pendingRequired: [], body: "", blocked: false, cancelledRequired: [], running: [], cancelled: [] },
    "an approval and the workers' own comments are not feedback");
  assert.deepEqual(run.reads.pulls, [["netboxlabs/nbl-ui-netbox", 806]], "the pull request is read once, from the snapshot of its repository");
});

test("the failing checks are the required ones, or every one where none is required, newest per name, and a cancelled run is not a failure", async () => {
  const unrequired = await feedbackWith({ checks: [
    checkRunAt("typecheck", "FAILURE", { minute: 10 }), checkRunAt("typecheck", "SUCCESS", { minute: 20 }), checkRunAt("suite", "TIMED_OUT", { minute: 30 }), checkRunAt("lint", "CANCELLED", { minute: 40 }),
    { __typename: "StatusContext", context: "netlify", state: "ERROR", createdAt: at(35), isRequired: false },
  ] });
  assert.deepEqual([unrequired?.failing, unrequired?.failedAt], [["suite", "netlify"], ms(35)], "a re-run that passed replaces the failure it re-ran");
  const required = await feedbackWith({ checks: [checkRunAt("gate", "SUCCESS", { minute: 10, isRequired: true }), checkRunAt("suite", "FAILURE", { minute: 30 })] });
  assert.deepEqual([required?.failing, required?.failedAt], [[], null], "with a required check, only the required ones count");
});

test("A11-286: BEHIND reads as behind, and CLEAN, DIRTY and a pull request still being computed as not", async () => {
  assert.equal(await behindOf("BEHIND"), true);
  assert.deepEqual(await Promise.all(["CLEAN", "DIRTY", "BLOCKED", "UNKNOWN"].map(behindOf)), [false, false, false, false]);
});

test("A11-82: a pull request that conflicts with its base is conflicting, whichever GitHub says it by, and one still being computed is not", async () => {
  const both = await feedbackWith({ mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" });
  const mergeable = await feedbackWith({ mergeable: "CONFLICTING" });
  assert.deepEqual([both?.conflicting, mergeable?.conflicting], [true, true]);
  const dirty = await feedbackWith({ mergeStateStatus: "DIRTY" });
  assert.equal(dirty?.conflicting, true, "a DIRTY pull request with a mergeable of its own is still conflicting");
  for (const state of [{ mergeable: "MERGEABLE" }, { mergeStateStatus: "BEHIND" }, { mergeStateStatus: "BLOCKED" }, { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }]) {
    const feedback = await feedbackWith(state);
    assert.equal(feedback?.conflicting, false, `${JSON.stringify(state)} is no conflict`);
  }
  const read = await feedbackWith({ base: "release/2", files: ["src/ticket-mode/pool/pool.ts", "src/ticket-mode/server.ts"] });
  assert.deepEqual([read?.base, read?.files], ["release/2", ["src/ticket-mode/pool/pool.ts", "src/ticket-mode/server.ts"]], "the base and the files it changes are read");
  await filePagesAreRead();
  await pagesPastTheCapAreCutShort();
  await firstPageShapesLeaveFilesUnknown();
  await laterPageOfAnotherShapeAddsNothing();
});

/** Every page of the pull request's files is read, and the list is then complete. */
async function filePagesAreRead(): Promise<void> {
  const paging = await readPullFeedback(URL, "me", { snapshots: paged({ first: page(["a.ts"], { hasNextPage: true, endCursor: "c1" }), second: page(["b.ts"], { hasNextPage: false, endCursor: null }) }) });
  assert.deepEqual([paging?.files, paging?.filesComplete], [["a.ts", "b.ts"], true], "every page is read, and the list is then complete");
}

/** Pages past the cap are not read, the list says it is cut short, and a page that cannot be read is no reading at all. */
async function pagesPastTheCapAreCutShort(): Promise<void> {
  let calls = 0;
  const forever = snapshotsHolding({ ...pullWith(), files: page(["a.ts"], { hasNextPage: true, endCursor: "c1" }) }, { files: () => { calls += 1; return page(["a.ts"], { hasNextPage: true, endCursor: "c1" }); } });
  const cut = await readPullFeedback(URL, "me", { snapshots: forever });
  assert.deepEqual([cut?.filesComplete, calls], [false, MAX_FILE_PAGES - 1], "pages past the cap are not read (the first page came with the pull request), and the list says it is cut short");
  const firstOnly = paged({ first: page(["a.ts"], { hasNextPage: true, endCursor: "c1" }) });
  const unreadable = await readPullFeedback(URL, "me", { snapshots: firstOnly });
  assert.equal(unreadable, null, "a page that cannot be read is no reading at all");
}

/** A first page of any unreadable shape leaves the files unknown, not none, and a page of no files that says no more follow is a complete, empty list. */
async function firstPageShapesLeaveFilesUnknown(): Promise<void> {
  for (const [why, files] of [
    ["missing", undefined], ["null", null], ["not an object", "all of them"], ["without its nodes", { pageInfo: { hasNextPage: false, endCursor: null } }],
    ["without its pageInfo", { nodes: [{ path: "a.ts" }] }], ["with a pageInfo that does not say if more follow", { nodes: [], pageInfo: {} }],
    ["with a node that has no path", { nodes: [{}], pageInfo: { hasNextPage: false, endCursor: null } }],
  ] as const) {
    const feedback = await feedbackOfFiles(files);
    assert.equal(feedback?.filesComplete, false, `a first page ${why} leaves the files unknown, not none`);
  }
  const empty = await feedbackOfFiles(page([], { hasNextPage: false, endCursor: null }));
  assert.deepEqual([empty?.files, empty?.filesComplete], [[], true], "a page of no files that says no more follow is a complete, empty list");
}

/** A later page of another shape adds nothing and leaves the list incomplete. */
async function laterPageOfAnotherShapeAddsNothing(): Promise<void> {
  const brokenSecond = await readPullFeedback(URL, "me", { snapshots: paged({ first: page(["a.ts"], { hasNextPage: true, endCursor: "c1" }), second: { nodes: [{ path: "b.ts" }] } }) });
  assert.deepEqual([brokenSecond?.files, brokenSecond?.filesComplete], [["a.ts"], false], "a later page of another shape adds nothing and leaves the list incomplete");
}

test("a pull request that cannot be read is null, never no feedback, and a merged or closed one says so", async () => {
  assert.equal(await readPullFeedback(URL, "me", { snapshots: snapshotsOf({}) }), null, "a repository the snapshots cannot read");
  assert.equal(await readPullFeedback(URL, "me", { snapshots: answering(null).run }), null, "no such pull request");
  assert.equal(await readPullFeedback(URL, "me", { snapshots: snapshotsHolding({ number: 806, state: undefined }) }), null, "an answer without a state");
  const defaults = pullWith();
  assert.equal(await readPullFeedback("https://linear.app/x/issue/NBF-1", "me", { snapshots: answering(defaults).run }), null, "not a pull request's address");
  const merged = await feedbackWith({ state: "MERGED" });
  assert.equal(merged?.state, "merged");
  const closed = await feedbackWith({ state: "CLOSED" });
  assert.equal(closed?.state, "closed");
  assert.deepEqual(pullOf(URL), { owner: "netboxlabs", repo: "nbl-ui-netbox", number: 806 });
});

test("the workers' account is the login gh acts as, and null when gh cannot say", async () => {
  assert.equal(await readOwnLogin((arguments_) => (arguments_.join(" ") === "api user --jq .login" ? "worker-bot\n" : "")), "worker-bot");
  assert.equal(await readOwnLogin(() => { throw new Error("not logged in"); }), null);
  assert.equal(await readOwnLogin(() => "\n"), null);
});

test("A11-153: the head commit, whether GitHub says the pull request is mergeable, and whether a reviewer other than the workers' account approved that head are read", async () => {
  const withHead = await feedbackWith({ head: "h2" }, "worker-bot");
  assert.equal(withHead?.head, "h2");
  const headless = await feedbackWith({}, "worker-bot");
  assert.equal(headless?.head, null, "a pull request GitHub gives no head for has none");
  assert.deepEqual(await Promise.all(["MERGEABLE", "UNKNOWN", "CONFLICTING"].map(mergeableOf)), [true, false, false], "UNKNOWN is not mergeable");
  assert.equal(await approvedAt({ head: "h2", reviews: [review("APPROVED", 5, { oid: "h2" })] }), true);
  assert.equal(await approvedAt({ head: "h2", reviews: [review("APPROVED", 5, { oid: "h1" })] }), false, "an approval of an earlier commit says nothing of the head");
  assert.equal(await approvedAt({ head: "h2", reviews: [review("APPROVED", 5, { oid: "h2" }), review("CHANGES_REQUESTED", 9, { oid: "h2" })] }), false, "the newest verdict on the head decides");
  assert.equal(await approvedAt({ head: "h2", reviews: [review("CHANGES_REQUESTED", 5, { oid: "h2" }), review("APPROVED", 9, { oid: "h2" })] }), true);
  assert.equal(await approvedAt({ head: "h2", reviews: [review("APPROVED", 5, { oid: "h2", login: "worker-bot" })] }), false, "the workers' own account does not approve its own work");
  assert.equal(await approvedAt({ head: "h2", reviews: [review("COMMENTED", 9, { oid: "h2" }), review("APPROVED", 5, { oid: "h2" })] }), true, "a comment takes no side");
  assert.equal(await approvedAt({ reviews: [review("APPROVED", 5, { oid: "h2" })] }), false, "with no head to approve there is no approval");
});

test("A11-154: each failing check carries the address of its job's page, from the newest run of its name, and a check with none carries null", async () => {
  const read = await feedbackWith({ head: "a".repeat(40), checks: [
    linkedRun("suite", "FAILURE", { minute: 10, detailsUrl: jobPage(100) }), linkedRun("suite", "FAILURE", { minute: 20, detailsUrl: jobPage(200) }), linkedRun("typecheck", "SUCCESS", { minute: 5, detailsUrl: jobPage(300) }), linkedRun("typecheck", "FAILURE", { minute: 1, detailsUrl: jobPage(150) }),
    linkedRun("lint", "FAILURE", { minute: 30, detailsUrl: null }), { __typename: "StatusContext", context: "netlify", state: "FAILURE", createdAt: at(35), isRequired: false },
  ] });
  assert.deepEqual(read?.failures, [{ name: "suite", detailsUrl: jobPage(200) }, { name: "lint", detailsUrl: null }, { name: "netlify", detailsUrl: null }],
    "the newest run of a name, its address or none; a commit status has no job page; a name that passed since is not failing");
  assert.deepEqual(read?.failing, ["suite", "lint", "netlify"], "the names are the ones the board has always read");
  assert.equal(read?.head, "a".repeat(40), "the head the checks ran on is the head they are answered at");
  const green = await feedbackWith({ head: "b".repeat(40) });
  assert.deepEqual(green?.failures, [], "a green head has none");
});

test("A11-154: a job behind a required roll-up that failed is listed with the checks, though the board answers only the required one", async () => {
  const read = await feedbackWith({ head: "a".repeat(40), checks: [failedJobRun("gate", 30, { isRequired: true }), failedJobRun("suite", 20, { isRequired: false }), failedJobRun("lint", 10, { isRequired: false })] });
  assert.deepEqual(read?.failing, ["gate"], "only the required check is answered");
  assert.deepEqual(read?.failures?.map(({ name }) => name), ["gate", "suite", "lint"], "and the jobs behind it are listed with it");
  const passing = await feedbackWith({ checks: [{ ...failedJobRun("gate", 30, { isRequired: true }), conclusion: "SUCCESS" }, failedJobRun("suite", 20, { isRequired: false })] });
  assert.deepEqual([passing?.failing, passing?.failures?.map(({ name }) => name)], [[], ["suite"]], "a non-required check that is red beside a required one that passed answers nothing");
});

test("A11-179: the verdict at the head counts the reviewer's account as well as anyone's, and leaves out the workers' own, where approvedAtHead leaves out the accounts it is told to", async () => {
  const approved = await verdictFeedback([review("APPROVED", 5, { oid: "h2", login: "a11ign-reviewer" })]);
  assert.deepEqual([approved?.approvedAtHead, approved?.verdictAtHead], [false, "approved"], "the reviewer's approval is the board's verdict, and not a person's answer to its feedback");
  const earlier = await verdictFeedback([review("APPROVED", 5, { oid: "h1", login: "alice" })]);
  assert.equal(earlier?.verdictAtHead, "none", "an approval of an earlier commit says nothing of the head");
  const newest = await verdictFeedback([review("APPROVED", 5, { oid: "h2", login: "alice" }), review("CHANGES_REQUESTED", 9, { oid: "h2", login: "a11ign-reviewer" })]);
  assert.equal(newest?.verdictAtHead, "changes-requested", "the newest verdict on the head decides");
  const own = await verdictFeedback([review("APPROVED", 5, { oid: "h2", login: "worker-bot" })]);
  assert.equal(own?.verdictAtHead, "none", "the workers' own account does not approve its own work");
  const commented = await verdictFeedback([review("COMMENTED", 9, { oid: "h2", login: "alice" })]);
  assert.equal(commented?.verdictAtHead, "none", "a comment takes no side");
  const headless = await feedbackWith({ reviews: [review("APPROVED", 5, { oid: "h2", login: "alice" })] }, "worker-bot");
  assert.equal(headless?.verdictAtHead, "none", "with no head there is nothing to approve");
});

test("A11-179: GitHub's review decision is read in the board's words, null for a branch that requires no review, and left out when GitHub does not say", async () => {
  assert.deepEqual(await Promise.all(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED", null].map(reviewDecisionOf)), ["approved", "changes-requested", "review-required", null]);
  const absent = await feedbackWith({ reviewDecision: undefined });
  assert.equal("reviewDecision" in (absent ?? {}), false, "an answer without it is no answer: absent is not null");
  const unknown = await feedbackWith({ reviewDecision: "SOMETHING_NEW" });
  assert.equal("reviewDecision" in (unknown ?? {}), false, "nor is a word this does not know");
});

test("A11-179: the checks that have not passed are named, newest run per name: running, cancelled or stale ones, and only the required ones where any is required", async () => {
  assert.deepEqual(await pendingOf([pendingRun("gate", null, { minute: 10, isRequired: true }), pendingRun("suite", null, { minute: 11, isRequired: false }), pendingRun("lint", "SUCCESS", { minute: 12, isRequired: true })]), ["gate"], "a required check with no conclusion is pending; one that is not required, or has passed, is not");
  assert.deepEqual(await pendingOf([pendingRun("gate", "CANCELLED", { minute: 10, isRequired: true }), pendingRun("lint", "STALE", { minute: 11, isRequired: true }), pendingRun("docs", "SKIPPED", { minute: 12, isRequired: true }), pendingRun("types", "NEUTRAL", { minute: 13, isRequired: true })]), ["gate", "lint"], "GitHub holds a merge on a cancelled or stale required check, and not on a skipped or neutral one");
  assert.deepEqual(await pendingOf([pendingRun("gate", "FAILURE", { minute: 10, isRequired: true })]), [], "a failure is red, which `failing` says, and not pending");
  assert.deepEqual(await pendingOf([pendingRun("gate", "FAILURE", { minute: 10, isRequired: true }), pendingRun("gate", null, { minute: 20, isRequired: true })]), ["gate"], "a rerun that is under way replaces the failure it re-runs");
  assert.deepEqual(await pendingOf([pendingRun("gate", null, { minute: 10, isRequired: true }), pendingRun("gate", "SUCCESS", { minute: 20, isRequired: true })]), [], "and a run that finished after it replaces one still shown running");
  assert.deepEqual(await pendingOf([pendingRun("suite", null, { minute: 10, isRequired: false }), pendingRun("lint", "SUCCESS", { minute: 11, isRequired: false }), pendingRun("docs", "CANCELLED", { minute: 12, isRequired: false })]), ["suite", "docs"], "with no required check every check counts, as it does for the red ones");
  assert.deepEqual(await pendingOf([{ __typename: "StatusContext", context: "netlify", state: "PENDING", createdAt: at(5), isRequired: true }, { __typename: "StatusContext", context: "audit", state: "SUCCESS", createdAt: at(5), isRequired: true }]), ["netlify"], "a commit status is pending while it says so");
  assert.deepEqual(await pendingOf([]), [], "a head with no checks has none pending");
});

test("A11-179: the pull request's body is read, for the `Blocked-by:` line that names the ticket owning what it waits on", async () => {
  assert.equal(await bodyOf("Refs A11-179\n\nBlocked-by: A11-127"), "Refs A11-179\n\nBlocked-by: A11-127");
  assert.equal(await bodyOf(undefined), "", "a body GitHub does not give is empty");
});

test("HEY-369: when the body was last edited is read, null for never, and left out when the answer does not carry the field", async () => {
  const edited = await lastEditedFeedback(at(5));
  assert.equal(edited?.bodyEditedAt, ms(5));
  const never = await lastEditedFeedback(null);
  assert.equal(never?.bodyEditedAt, "never");
  const unknown = await feedbackOfPull(pullWith());
  assert.equal(Object.hasOwn(unknown ?? {}, "bodyEditedAt"), false);
});

test("HEY-369: a pull request from a fork is marked, and one of the repository's own is not", async () => {
  const fork = await forkFeedback({ ...pullWith(), isCrossRepository: true });
  assert.equal(fork?.fromFork, true);
  const own = await forkFeedback({ ...pullWith(), isCrossRepository: false });
  assert.equal(Object.hasOwn(own ?? {}, "fromFork"), false);
});

test("A11-291: `armed` says whether auto-merge is on for the pull request, and is left out when the answer does not carry the field", async () => {
  const on = await armedFeedback({ enabledAt: at(5) });
  assert.equal(on?.armed, true, "auto-merge is enabled");
  const off = await armedFeedback(null);
  assert.equal(off?.armed, false, "GitHub answers null for a pull request with auto-merge off");
  const unknown = await feedbackWith({}, "worker-bot");
  assert.equal(Object.hasOwn(unknown ?? {}, "armed"), false, "an answer without the field is the host not saying, which is not 'off'");
});

test("A11-342: BLOCKED reads as blocked, and CLEAN, BEHIND and a pull request still being computed as not", async () => {
  assert.deepEqual(await Promise.all(["BLOCKED", "CLEAN", "BEHIND", "DIRTY", "UNKNOWN"].map(blockedOf)), [true, false, false, false, false]);
});

test("A11-342: a required check whose runs on the head are one green and one cancelled lists the cancelled run, which the other run's green does not excuse", async () => {
  const read = await feedbackWith({ mergeStateStatus: "BLOCKED", checks: [gateRun("SUCCESS", 40_438_392_487, { minute: 30 }), gateRun("CANCELLED", 40_438_392_613, { minute: 31 })] });
  assert.deepEqual(read?.cancelledRequired, [{ name: "gate", detailsUrl: RUN_URL(40_438_392_613, 40_438_392_614) }], "only the cancelled run is listed, with the address of its job");
  assert.deepEqual([read?.blocked, read?.failing, read?.pendingRequired], [true, [], ["gate"]], "it is not a failure; it is a required check that has not passed");
});

test("A11-342: a required run that failed or is still running, beside a cancelled one, leaves the list empty: the pull request waits on something else", async () => {
  assert.deepEqual(await cancelledRequiredOf([gateRun("CANCELLED", 1, { minute: 30 }), gateRun("FAILURE", 3, { minute: 31, name: "suite" })]), [], "a red required check");
  assert.deepEqual(await cancelledRequiredOf([gateRun("CANCELLED", 1, { minute: 30 }), gateRun(null, 3, { minute: 31, name: "suite" })]), [], "a required check still running");
  assert.deepEqual(await cancelledRequiredOf([gateRun("CANCELLED", 1, { minute: 30 }), { __typename: "StatusContext", context: "netlify", state: "PENDING", createdAt: at(32), isRequired: true }]), [], "a required commit status that has not passed");
  assert.deepEqual(await cancelledRequiredOf([gateRun("CANCELLED", 1, { minute: 30, isRequired: false }), gateRun("SUCCESS", 3, { minute: 31 })]), [], "a cancelled run of a check that is not required blocks nothing");
  assert.deepEqual(await cancelledRequiredOf([gateRun("SUCCESS", 1, { minute: 30 }), gateRun("SKIPPED", 3, { minute: 31, name: "docs" }), gateRun("NEUTRAL", 5, { minute: 32, name: "types" })]), [], "all green, skipped and neutral: nothing is cancelled");
});

test("A11-342: a rollup cut at 100 entries says nothing is only cancelled, since a red or running required run may be past the cut", async () => {
  const pull = pullWith({ mergeStateStatus: "BLOCKED", checks: [gateRun("SUCCESS", 1, { minute: 30 }), gateRun("CANCELLED", 3, { minute: 31 })] });
  const cut = ({ hasNextPage }: RollupPageSpec) => ({ ...pull, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage }, nodes: pull.commits.nodes[0].commit.statusCheckRollup.contexts.nodes } } } }] } });
  const complete = await readPullFeedback(URL, "me", { snapshots: answering(cut({ hasNextPage: false })).run });
  assert.deepEqual(complete?.cancelledRequired?.map(({ name }) => name), ["gate"]);
  const partial = await readPullFeedback(URL, "me", { snapshots: answering(cut({ hasNextPage: true })).run });
  assert.deepEqual(partial?.cancelledRequired, []);
});

/**
 * The feedback read of a pull request in a repository that is `private` and holds the merge bot on its default branch (`bot`) or on the pull request's head (`headBot`) or not; the snapshots it is read from are returned beside it.
 * @param repository the repository's flags, and where its merge bot is
 * @param checks the check runs and statuses the head's rollup holds
 * @param options the read's options
 * @param options.hasNextPage whether the rollup has more pages than the one read
 */
const readInRepository = async (repository: RepositoryFlags, checks: unknown[], { hasNextPage = false }: RollupPageSpec = {}) => {
  const pull = pullWith({ checks, head: "b".repeat(40) });
  pull.commits.nodes[0].commit.statusCheckRollup.contexts = { pageInfo: { hasNextPage }, nodes: checks } as never;
  const snapshots = snapshotsHolding(pull, { flow: { private: repository.isPrivate === true, mergeBot: repository.bot !== null && repository.bot !== undefined }, headBots: repository.headBot === null || repository.headBot === undefined ? {} : { [`806@${"b".repeat(40)}`]: true } });
  const feedback = await readPullFeedback(URL, "me", { snapshots });
  return Object.assign(feedback ?? {}, { snapshots }) as NonNullable<Awaited<ReturnType<typeof readPullFeedback>>> & { snapshots: typeof snapshots };
};
const MERGE_BOT = { isPrivate: true, bot: { __typename: "Blob" } };

test("A11-341: in a merge-bot repository with no required check, `gate` is the one the pull request waits on: a red check that is not the merge condition is listed and holds nothing", async () => {
  const read = await readInRepository(MERGE_BOT, [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })]);
  assert.deepEqual([read?.failing, read?.failedAt, read?.pendingRequired], [[], null, []], "gate is green: nothing is counted, so no feedback round is opened for capture");
  assert.deepEqual(read?.failures.map(({ name }) => name), ["capture"], "it is still listed, so a round can name the job behind a roll-up that failed");
});

test("A11-341: in a merge-bot repository a red `gate` reads red, and a gate still running or not reported is what the pull request waits on", async () => {
  const red = await readInRepository(MERGE_BOT, [check("gate", "FAILURE", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })]);
  assert.deepEqual([red?.failing, red?.failedAt], [["gate"], ms(10)], "only the gate counts, as today a required check does");
  const running = await readInRepository(MERGE_BOT, [check("gate", null, { minute: 10 }), check("capture", "FAILURE", { minute: 20 })]);
  assert.deepEqual([running?.failing, running?.pendingRequired], [[], ["gate"]]);
  const missing = await readInRepository(MERGE_BOT, [check("capture", null, { minute: 20 })]);
  assert.deepEqual(missing?.pendingRequired, [], "a gate with no run on the head is not in the rollup, as a required check of a ruleset is not");
});

test("A11-341: a repository with neither a ruleset nor the merge bot counts every check as before, and a ruleset's required checks win over the merge bot", async () => {
  const checks = [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })];
  for (const repository of [{ isPrivate: false, bot: null }, { isPrivate: true, bot: null }, { isPrivate: false, bot: { __typename: "Blob" } }, {}]) {
    const read = await readInRepository(repository, checks);
    assert.deepEqual(read?.failing, ["capture"], JSON.stringify(repository));
  }
  const ruleset = await readInRepository(MERGE_BOT, [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20, isRequired: true })]);
  assert.deepEqual(ruleset?.failing, ["capture"], "GitHub names capture required: that is the condition, not gate");
});

test("A11-341: a rollup of more than one page is not read in full, so `gate` is not taken as the one required check: the checks seen count as before", async () => {
  const checks = [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })];
  const more = await readInRepository(MERGE_BOT, checks, { hasNextPage: true });
  assert.deepEqual(more?.failing, ["capture"]);
  const whole = await readInRepository(MERGE_BOT, checks, { hasNextPage: false });
  assert.deepEqual(whole?.failing, []);
});

test("A11-344: the pull request that adds the merge bot waits on `gate` alone: the default branch has none, its head holds it", async () => {
  const checks = [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })];
  const adding = await readInRepository({ isPrivate: true, bot: null, headBot: { __typename: "Blob" } }, checks);
  assert.deepEqual([adding?.failing, adding?.failedAt, adding?.pendingRequired], [[], null, []], "gate is green: capture opens no feedback round");
  assert.deepEqual(adding?.failures.map(({ name }) => name), ["capture"], "it is still listed");
  const red = await readInRepository({ isPrivate: true, bot: null, headBot: { __typename: "Blob" } }, [check("gate", "FAILURE", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })]);
  assert.deepEqual(red?.failing, ["gate"], "a red gate reads red");
});

test("A11-344: a private repository with the bot on neither its default branch nor its head, and a public one whose head holds it, count every check as before", async () => {
  const checks = [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })];
  for (const repository of [{ isPrivate: true, bot: null, headBot: null }, { isPrivate: false, bot: null, headBot: { __typename: "Blob" } }]) {
    const read = await readInRepository(repository, checks);
    assert.deepEqual(read?.failing, ["capture"], JSON.stringify(repository));
  }
});

test("A11-344: the head's file is asked only for a private repository without the bot on its default branch, whose pull request has no required check, and once for that head", async () => {
  const checks = [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })];
  const asked = await readInRepository({ isPrivate: true, bot: null }, checks);
  assert.deepEqual(asked.snapshots.reads.heads, [`806@${"b".repeat(40)}`]);
  const holding = await readInRepository(MERGE_BOT, checks);
  assert.deepEqual(holding.snapshots.reads.heads, [], "the default branch holds the bot: the head is not asked");
  const publicRepository = await readInRepository({ isPrivate: false, bot: null }, checks);
  assert.deepEqual(publicRepository.snapshots.reads.heads, [], "a public repository has no merge bot flow");
  const required = await readInRepository({ isPrivate: true, bot: null }, [check("gate", "SUCCESS", { minute: 10, isRequired: true })]);
  assert.deepEqual(required.snapshots.reads.heads, [], "a required check decides: the head is not asked");
  const cut = await readInRepository({ isPrivate: true, bot: null }, checks, { hasNextPage: true });
  assert.deepEqual(cut.snapshots.reads.heads, [], "a rollup cut at a page counts the checks seen: the head is not asked");
});

const GATE_BRANCH_PROTECTION = { branchProtectionRule: { requiredStatusChecks: [{ context: "gate" }] } };
/**
 * The pull request with `checks` on its head, whose base has the rules `baseRef`.
 * @param checks the check runs and statuses the head's rollup holds
 * @param baseRef the base branch's rules, as the query answers them
 */
const requiring = (checks: unknown[], baseRef: unknown = GATE_BRANCH_PROTECTION) => ({ ...pullWith({ checks }), baseRef });

test("HEY-278: on a first attempt the required gate has no check run yet, so every check in progress is listed, with its start and its job, and a queued one is not", async () => {
  const queued = { ...inProgress("suite", 5, 3), status: "QUEUED" };
  const feedback = await feedbackOfPull(requiring([inProgress("ui", 5, 2), queued, { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: jobUrl(5, 4) }]));
  assert.deepEqual(feedback?.running, [{ name: "ui", startedAt: ms(1), detailsUrl: jobUrl(5, 2) }]);
});

test("HEY-278: on a rerun the cancelled gate of the attempt before brings in the jobs of its run, and no other workflow's", async () => {
  const gate = { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED", isRequired: true, detailsUrl: jobUrl(5, 9) };
  const feedback = await feedbackOfPull(requiring([gate, inProgress("ui", 5, 12), inProgress("preview", 6, 1)]));
  assert.deepEqual(feedback?.running?.map(({ name }) => name), ["ui"]);
});

test("HEY-278: a required check that has not come to the head makes every check in progress count, though another required one is there", async () => {
  const baseRef = { branchProtectionRule: { requiredStatusChecks: [{ context: "gate" }, { context: "title" }] } };
  const title = { __typename: "CheckRun", name: "title", status: "COMPLETED", conclusion: "SUCCESS", isRequired: true, detailsUrl: jobUrl(6, 1) };
  const feedback = await feedbackOfPull(requiring([title, inProgress("ui", 5, 2)], baseRef));
  assert.deepEqual(feedback?.running?.map(({ name }) => name), ["ui"]);
});

test("HEY-278: a cancelled check is listed for each run whose newest attempt of it was cancelled, required or not, whatever another run came to", async () => {
  const checks = [jobCheck("bench", "CANCELLED", [5, 1]), jobCheck("ui", "CANCELLED", [5, 2]), jobCheck("ui", "SUCCESS", [5, 3]), jobCheck("ui", "CANCELLED", [6, 4]), jobCheck("lint", "FAILURE", [5, 5])];
  const read = await feedbackOfPull(pullWith({ checks }));
  assert.deepEqual(read?.cancelled, [{ name: "bench", detailsUrl: jobUrl(5, 1) }, { name: "ui", detailsUrl: jobUrl(6, 4) }]);
});

const BOARD_APP = "atomaut-scheduler[bot]";

/**
 * An author as GraphQL answers: an App is a `Bot` under its bare name, a person a `User`.
 * @param login the login GraphQL gives the author
 */
const bot = (login: string) => ({ login, __typename: "Bot" });
const user = (login: string) => ({ login, __typename: "User" });

test("HEY-352: what the board's own App posted is no feedback, though gh names it with [bot] and GraphQL without", async () => {
  const board = bot("atomaut-scheduler");
  const ownPull = pullWith({
    reviews: [{ state: "COMMENTED", submittedAt: at(5), author: board }],
    comments: [{ createdAt: at(10), author: board }],
    threads: [{ createdAt: at(20), author: board }],
  });
  const own = await feedbackOfPull(ownPull, BOARD_APP);
  assert.deepEqual([own?.feedbackAt, own?.authors], [null, []]);
});

test("HEY-352: a request by another App under the board's newer record is still the feedback", async () => {
  const otherApp = pullWith({ comments: [
    { createdAt: at(10), body: "<!-- dependabot-auto:red -->", author: bot("octo-sts") },
    { createdAt: at(20), body: "rereview: still not convinced", author: bot("atomaut-scheduler") },
  ] });
  const read = await feedbackOfPull(otherApp, BOARD_APP);
  assert.deepEqual([read?.feedbackAt, read?.authors], [ms(10), ["octo-sts"]]);
});

test("HEY-352: a person who holds the App's bare name is not the App", async () => {
  const personPull = pullWith({ comments: [{ createdAt: at(10), author: user("atomaut-scheduler") }] });
  const read = await feedbackOfPull(personPull, BOARD_APP);
  assert.deepEqual([read?.feedbackAt, read?.authors], [ms(10), ["atomaut-scheduler"]]);
});

/**
 * The authors the feedback keeps on a comment by `author`, with `ignored` left out.
 * @param ignored the login left out, as the workers give it
 * @param author the author of the comment, as GraphQL answers
 */
const authorsLeft = async (ignored: string, author: AuthorSpec) => {
  const feedback = await feedbackOfPull(pullWith({ comments: [{ createdAt: at(10), author }] }), "me", [ignored]);
  return feedback?.authors;
};

test("HEY-352: an ignored App is left out under either spelling when it is named with [bot], and by its bare name as before", async () => {
  assert.deepEqual(await authorsLeft("a11ign-reviewer[bot]", bot("a11ign-reviewer")), []);
  assert.deepEqual(await authorsLeft("a11ign-reviewer[bot]", bot("a11ign-reviewer[bot]")), []);
  assert.deepEqual(await authorsLeft("a11ign-reviewer", bot("a11ign-reviewer")), []);
});

/**
 * The pull request whose head `h2` the board's App or a reviewer reviewed, as `login` gives the reviewer.
 * @param login the reviewer's login, as the App or the person is named
 */
const boardPull = (login: string) => pullWith({ head: "h2", reviews: [reviewAtHead("APPROVED", bot(login))] });

test("HEY-352: the board's App rules on no head, and an ignored reviewer App's verdict still counts", async () => {
  const own = await feedbackOfPull(boardPull("atomaut-scheduler"), BOARD_APP, ["a11ign-reviewer[bot]"]);
  assert.deepEqual([own?.approvedAtHead, own?.verdictAtHead], [false, "none"]);
  const reviewers = await feedbackOfPull(boardPull("a11ign-reviewer"), BOARD_APP, ["a11ign-reviewer[bot]"]);
  assert.deepEqual([reviewers?.approvedAtHead, reviewers?.verdictAtHead], [false, "approved"]);
});

test("a check's fields GitHub gives as null read as fields it leaves out", async () => {
  const unset = { conclusion: null, startedAt: null, completedAt: null, detailsUrl: null };
  const running = { __typename: "CheckRun", name: "suite", status: "IN_PROGRESS", isRequired: true };
  const read = await Promise.all([running, { ...running, ...unset }].map((one) => feedbackWith({ checks: [one] })));
  assert.deepEqual(read[1], read[0]);
  assert.deepEqual([read[1]?.pendingRequired, read[1]?.failing], [["suite"], []]);
});

test("a force push GitHub gives with a null commit says nothing of when the head arrived, as one with no commit", async () => {
  const push = { __typename: "HeadRefForcePushedEvent", createdAt: at(5) };
  const read = await Promise.all([push, { ...push, afterCommit: null }].map((one) => feedbackOfPull({ ...pullWith({ head: "h2" }), timelineItems: { nodes: [null, one] } })));
  assert.deepEqual(read[1], read[0]);
});

const concluded = (conclusion: string, runId: number, minute: number) => ({ __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion, completedAt: at(minute), detailsUrl: jobUrl(runId, runId + 1), isRequired: true });

test("HEY-583: a cancelled run of a higher number does not hide the failure of a lower one, which is red with its own job and time, and not pending", async () => {
  const feedback = await feedbackWith({ checks: [concluded("FAILURE", 10, 6), concluded("CANCELLED", 20, 3)] });
  assert.deepEqual([feedback?.failing, feedback?.failures, feedback?.failedAt, feedback?.pendingRequired], [["gate"], [{ name: "gate", detailsUrl: jobUrl(10, 11) }], ms(6), []]);
});

test("HEY-583: a success beside a cancelled run is still pending, and a cancelled run alone is not a failure", async () => {
  const beside = await feedbackWith({ checks: [concluded("SUCCESS", 10, 6), concluded("CANCELLED", 20, 3)] });
  const alone = await feedbackWith({ checks: [concluded("CANCELLED", 20, 3)] });
  assert.deepEqual([beside?.failing, beside?.pendingRequired, alone?.failing, alone?.pendingRequired], [[], ["gate"], [], ["gate"]]);
});
