// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `readPullFeedback` and `readOwnLogin` are handed a stub `run`; nothing here spawns `gh` or needs a token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { corePolicy } from "../../../src/plugins/policy.ts";
import { MAX_FILE_PAGES, pullOf, readOwnLogin, readPullFeedback as read } from "./pull-feedback.ts";
import type { PullSnapshots } from "./pull-snapshot.ts";
import { snapshotsHolding, snapshotsOf } from "./pull-snapshot-fixture.ts";

/**
 * The read, with core's own policy for which checks are red: what the plugin is given in a host.
 * @param url the address of the pull request
 * @param self the workers' own login, whose comments and reviews are not feedback
 * @param options the snapshots the read is answered from, and the other logins whose reviews approve nothing at the head, each named below
 * @param options.snapshots the snapshots the read is answered from, which hold the pull request
 * @param options.alsoIgnore the other logins whose reviews approve nothing at the head
 */
const readPullFeedback = (url: string, self: string, { snapshots, alsoIgnore = [] }: WrapperAsk) => read(url, self, { snapshots, policy: corePolicy(), alsoIgnore });

/** What the local read is asked besides the address and the account: the snapshots, and the other logins to ignore. */
type WrapperAsk = { snapshots: PullSnapshots; alsoIgnore?: readonly string[] };

const URL = "https://github.com/netboxlabs/nbl-ui-netbox/pull/806";
const at = (minute: number) => `2026-10-16T12:${String(minute).padStart(2, "0")}:00Z`;
const ms = (minute: number) => Date.parse(at(minute));

/**
 * Snapshots that hold `pull` as the pull request (`null`: the repository has none), as `run`, which the read is handed.
 * @param pull the pull request's fields, or null when the repository has none
 */
function answering(pull: Record<string, unknown> | null) {
  return { run: pull === null ? snapshotsOf({ "netboxlabs/nbl-ui-netbox": [] }) : snapshotsHolding(pull) };
}

const pullWith = ({ state = "OPEN", reviews = [] as unknown[], comments = [] as unknown[], threads = [] as unknown[], checks = [] as unknown[], mergeable = "MERGEABLE",
  mergeStateStatus = "CLEAN", base = "main", files = [] as string[], head = undefined as string | undefined, reviewDecision = undefined as string | null | undefined, body = undefined as string | undefined, autoMergeRequest = undefined as { enabledAt: string } | null | undefined } = {}) => ({
  state, headRefOid: head, reviewDecision, body, autoMergeRequest, mergeable, mergeStateStatus, baseRefName: base, files: { nodes: files.map((path) => ({ path })), pageInfo: { hasNextPage: false, endCursor: null } },
  reviews: { nodes: reviews }, comments: { nodes: comments }, reviewThreads: { nodes: threads.map((c) => ({ comments: { nodes: [c] } })) },
  commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: checks } } } }] },
});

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
    verdictAtHead: null, pendingRequired: [], body: "", blocked: false, cancelledRequired: [], running: [], cancelled: [] },
    "an approval and the workers' own comments are not feedback");
  assert.deepEqual(run.reads.pulls, [["netboxlabs/nbl-ui-netbox", 806]], "the pull request is read once, from the snapshot of its repository");
});

test("the failing checks are the required ones, or every one where none is required, newest per name, and a cancelled run is not a failure", async () => {
  const run = (name: string, conclusion: string | null, { minute, isRequired = false }: { minute: number; isRequired?: boolean }) => ({ __typename: "CheckRun", name, conclusion, completedAt: at(minute), isRequired });
  const unrequired = await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ checks: [
    run("typecheck", "FAILURE", { minute: 10 }), run("typecheck", "SUCCESS", { minute: 20 }), run("suite", "TIMED_OUT", { minute: 30 }), run("lint", "CANCELLED", { minute: 40 }),
    { __typename: "StatusContext", context: "netlify", state: "ERROR", createdAt: at(35), isRequired: false },
  ] })).run });
  assert.deepEqual([unrequired?.failing, unrequired?.failedAt], [["suite", "netlify"], ms(35)], "a re-run that passed replaces the failure it re-ran");
  const required = await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ checks: [run("gate", "SUCCESS", { minute: 10, isRequired: true }), run("suite", "FAILURE", { minute: 30 })] })).run });
  assert.deepEqual([required?.failing, required?.failedAt], [[], null], "with a required check, only the required ones count");
});

test("A11-286: BEHIND reads as behind, and CLEAN, DIRTY and a pull request still being computed as not", async () => {
  const behindOf = async (mergeStateStatus: string) => (await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ mergeStateStatus })).run }))?.behind;
  assert.equal(await behindOf("BEHIND"), true);
  assert.deepEqual(await Promise.all(["CLEAN", "DIRTY", "BLOCKED", "UNKNOWN"].map(behindOf)), [false, false, false, false]);
});

/**
 * A pages-shaped files answer: one node per path, and whether more pages follow, and where the next starts.
 * @param paths the paths on the page
 * @param pagination whether more pages follow, and where the next starts
 * @param pagination.hasNextPage whether more pages follow
 * @param pagination.endCursor the cursor the next page starts at, or null for none
 */
const page = (paths: string[], { hasNextPage, endCursor }: { hasNextPage: boolean; endCursor: string | null }) => ({ nodes: paths.map((path) => ({ path })), pageInfo: { hasNextPage, endCursor } });

/**
 * Snapshots holding the pull request's first files page, and the second page's answer -- or its failure.
 * @param pages the two pages the snapshots hold answers for
 * @param pages.first the first page, as the pull request carries it
 * @param pages.second the second page's answer, or none for a first page that is all there is
 */
const paged = (pages: { first: unknown; second?: unknown }) => snapshotsHolding({ ...pullWith(), files: pages.first }, { files: pages.second === undefined ? {} : { c1: pages.second } });

test("A11-82: a pull request that conflicts with its base is conflicting, whichever GitHub says it by, and one still being computed is not", async () => {
  const conflicting = async (fields: Parameters<typeof pullWith>[0]) => (await readPullFeedback(URL, "me", { snapshots: answering(pullWith(fields)).run }));
  assert.deepEqual([(await conflicting({ mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }))?.conflicting, (await conflicting({ mergeable: "CONFLICTING" }))?.conflicting], [true, true]);
  assert.equal((await conflicting({ mergeStateStatus: "DIRTY" }))?.conflicting, true, "a DIRTY pull request with a mergeable of its own is still conflicting");
  for (const state of [{ mergeable: "MERGEABLE" }, { mergeStateStatus: "BEHIND" }, { mergeStateStatus: "BLOCKED" }, { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }]) {
    assert.equal((await conflicting(state))?.conflicting, false, `${JSON.stringify(state)} is no conflict`);
  }
  const read = await conflicting({ base: "release/2", files: ["src/ticket-mode/pool/pool.ts", "src/ticket-mode/server.ts"] });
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
  assert.equal(await readPullFeedback(URL, "me", { snapshots: paged({ first: page(["a.ts"], { hasNextPage: true, endCursor: "c1" }) }) }), null, "a page that cannot be read is no reading at all");
}

/** A first page of any unreadable shape leaves the files unknown, not none, and a page of no files that says no more follow is a complete, empty list. */
async function firstPageShapesLeaveFilesUnknown(): Promise<void> {
  const answered = async (files: unknown) => (await readPullFeedback(URL, "me", { snapshots: snapshotsHolding({ ...pullWith(), files }) }));
  for (const [why, files] of [
    ["missing", undefined], ["null", null], ["not an object", "all of them"], ["without its nodes", { pageInfo: { hasNextPage: false, endCursor: null } }],
    ["without its pageInfo", { nodes: [{ path: "a.ts" }] }], ["with a pageInfo that does not say if more follow", { nodes: [], pageInfo: {} }],
    ["with a node that has no path", { nodes: [{}], pageInfo: { hasNextPage: false, endCursor: null } }],
  ] as const) {
    assert.equal((await answered(files))?.filesComplete, false, `a first page ${why} leaves the files unknown, not none`);
  }
  assert.deepEqual([(await answered(page([], { hasNextPage: false, endCursor: null })))?.files, (await answered(page([], { hasNextPage: false, endCursor: null })))?.filesComplete], [[], true], "a page of no files that says no more follow is a complete, empty list");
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
  assert.equal(await readPullFeedback("https://linear.app/x/issue/NBF-1", "me", { snapshots: answering(pullWith()).run }), null, "not a pull request's address");
  assert.equal((await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ state: "MERGED" })).run }))?.state, "merged");
  assert.equal((await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ state: "CLOSED" })).run }))?.state, "closed");
  assert.deepEqual(pullOf(URL), { owner: "netboxlabs", repo: "nbl-ui-netbox", number: 806 });
});

test("the workers' account is the login gh acts as, and null when gh cannot say", async () => {
  assert.equal(await readOwnLogin((args) => (args.join(" ") === "api user --jq .login" ? "worker-bot\n" : "")), "worker-bot");
  assert.equal(await readOwnLogin(() => { throw new Error("not logged in"); }), null);
  assert.equal(await readOwnLogin(() => "\n"), null);
});

test("A11-153: the head commit, whether GitHub says the pull request is mergeable, and whether a reviewer other than the workers' account approved that head are read", async () => {
  const read = async (fields: Parameters<typeof pullWith>[0]) => (await readPullFeedback(URL, "worker-bot", { snapshots: answering(pullWith(fields)).run }));
  const review = (state: string, minute: number, { oid, login = "a11ign-reviewer" }: { oid: string; login?: string }) => ({ state, submittedAt: at(minute), author: { login }, commit: { oid } });
  assert.equal((await read({ head: "h2" }))?.head, "h2");
  assert.equal((await read({}))?.head, null, "a pull request GitHub gives no head for has none");
  assert.deepEqual(await Promise.all(["MERGEABLE", "UNKNOWN", "CONFLICTING"].map(async (mergeable) => (await read({ mergeable }))?.mergeable)), [true, false, false], "UNKNOWN is not mergeable");
  assert.equal((await read({ head: "h2", reviews: [review("APPROVED", 5, { oid: "h2" })] }))?.approvedAtHead, true);
  assert.equal((await read({ head: "h2", reviews: [review("APPROVED", 5, { oid: "h1" })] }))?.approvedAtHead, false, "an approval of an earlier commit says nothing of the head");
  assert.equal((await read({ head: "h2", reviews: [review("APPROVED", 5, { oid: "h2" }), review("CHANGES_REQUESTED", 9, { oid: "h2" })] }))?.approvedAtHead, false, "the newest verdict on the head decides");
  assert.equal((await read({ head: "h2", reviews: [review("CHANGES_REQUESTED", 5, { oid: "h2" }), review("APPROVED", 9, { oid: "h2" })] }))?.approvedAtHead, true);
  assert.equal((await read({ head: "h2", reviews: [review("APPROVED", 5, { oid: "h2", login: "worker-bot" })] }))?.approvedAtHead, false, "the workers' own account does not approve its own work");
  assert.equal((await read({ head: "h2", reviews: [review("COMMENTED", 9, { oid: "h2" }), review("APPROVED", 5, { oid: "h2" })] }))?.approvedAtHead, true, "a comment takes no side");
  assert.equal((await read({ reviews: [review("APPROVED", 5, { oid: "h2" })] }))?.approvedAtHead, false, "with no head to approve there is no approval");
});

test("A11-154: each failing check carries the address of its job's page, from the newest run of its name, and a check with none carries null", async () => {
  const job = (id: number) => `https://github.com/netboxlabs/nbl-ui-netbox/actions/runs/${id}/job/${id + 1}`;
  const run = (name: string, conclusion: string, { minute, detailsUrl }: { minute: number; detailsUrl: string | null }) => ({ __typename: "CheckRun", name, conclusion, completedAt: at(minute), detailsUrl, isRequired: false });
  const read = await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ head: "a".repeat(40), checks: [
    run("suite", "FAILURE", { minute: 10, detailsUrl: job(100) }), run("suite", "FAILURE", { minute: 20, detailsUrl: job(200) }), run("typecheck", "SUCCESS", { minute: 5, detailsUrl: job(300) }), run("typecheck", "FAILURE", { minute: 1, detailsUrl: job(150) }),
    run("lint", "FAILURE", { minute: 30, detailsUrl: null }), { __typename: "StatusContext", context: "netlify", state: "FAILURE", createdAt: at(35), isRequired: false },
  ] })).run });
  assert.deepEqual(read?.failures, [{ name: "suite", detailsUrl: job(200) }, { name: "lint", detailsUrl: null }, { name: "netlify", detailsUrl: null }],
    "the newest run of a name, its address or none; a commit status has no job page; a name that passed since is not failing");
  assert.deepEqual(read?.failing, ["suite", "lint", "netlify"], "the names are the ones the board has always read");
  assert.equal(read?.head, "a".repeat(40), "the head the checks ran on is the head they are answered at");
  assert.deepEqual((await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ head: "b".repeat(40) })).run }))?.failures, [], "a green head has none");
});

test("A11-154: a job behind a required roll-up that failed is listed with the checks, though the board answers only the required one", async () => {
  const run = (name: string, minute: number, { isRequired }: { isRequired: boolean }) => ({ __typename: "CheckRun", name, conclusion: "FAILURE", completedAt: at(minute), detailsUrl: `https://github.com/x/y/actions/runs/${minute}/job/${minute + 1}`, isRequired });
  const read = await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ head: "a".repeat(40), checks: [run("gate", 30, { isRequired: true }), run("suite", 20, { isRequired: false }), run("lint", 10, { isRequired: false })] })).run });
  assert.deepEqual(read?.failing, ["gate"], "only the required check is answered");
  assert.deepEqual(read?.failures?.map(({ name }) => name), ["gate", "suite", "lint"], "and the jobs behind it are listed with it");
  const passing = await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ checks: [{ ...run("gate", 30, { isRequired: true }), conclusion: "SUCCESS" }, run("suite", 20, { isRequired: false })] })).run });
  assert.deepEqual([passing?.failing, passing?.failures?.map(({ name }) => name)], [[], ["suite"]], "a non-required check that is red beside a required one that passed answers nothing");
});

test("A11-179: the verdict at the head counts the reviewer's account as well as anyone's, and leaves out the workers' own, where approvedAtHead leaves out the accounts it is told to", async () => {
  const review = (state: string, minute: number, { oid, login }: { oid: string; login: string }) => ({ state, submittedAt: at(minute), author: { login }, commit: { oid } });
  const read = async (reviews: unknown[]) => (await readPullFeedback(URL, "worker-bot", { snapshots: answering(pullWith({ head: "h2", reviews })).run, alsoIgnore: ["a11ign-reviewer"] }));
  const approved = await read([review("APPROVED", 5, { oid: "h2", login: "a11ign-reviewer" })]);
  assert.deepEqual([approved?.approvedAtHead, approved?.verdictAtHead], [false, "approved"], "the reviewer's approval is the board's verdict, and not a person's answer to its feedback");
  assert.equal((await read([review("APPROVED", 5, { oid: "h1", login: "alice" })]))?.verdictAtHead, null, "an approval of an earlier commit says nothing of the head");
  assert.equal((await read([review("APPROVED", 5, { oid: "h2", login: "alice" }), review("CHANGES_REQUESTED", 9, { oid: "h2", login: "a11ign-reviewer" })]))?.verdictAtHead, "changes-requested", "the newest verdict on the head decides");
  assert.equal((await read([review("APPROVED", 5, { oid: "h2", login: "worker-bot" })]))?.verdictAtHead, null, "the workers' own account does not approve its own work");
  assert.equal((await read([review("COMMENTED", 9, { oid: "h2", login: "alice" })]))?.verdictAtHead, null, "a comment takes no side");
  const headless = await readPullFeedback(URL, "worker-bot", { snapshots: answering(pullWith({ reviews: [review("APPROVED", 5, { oid: "h2", login: "alice" })] })).run });
  assert.equal(headless?.verdictAtHead, null, "with no head there is nothing to approve");
});

test("A11-179: GitHub's review decision is read in the board's words, null for a branch that requires no review, and left out when GitHub does not say", async () => {
  const decision = async (reviewDecision: string | null | undefined) => (await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ reviewDecision })).run }));
  assert.deepEqual(await Promise.all(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED", null].map(async (value) => (await decision(value))?.reviewDecision)), ["approved", "changes-requested", "review-required", null]);
  assert.equal("reviewDecision" in (await decision(undefined) ?? {}), false, "an answer without it is no answer: absent is not null");
  assert.equal("reviewDecision" in (await decision("SOMETHING_NEW") ?? {}), false, "nor is a word this does not know");
});

test("A11-179: the checks that have not passed are named, newest run per name: running, cancelled or stale ones, and only the required ones where any is required", async () => {
  const run = (name: string, conclusion: string | null, { minute, isRequired }: { minute: number; isRequired: boolean }) => ({ __typename: "CheckRun", name, conclusion, startedAt: at(minute), completedAt: conclusion === null ? null : at(minute), isRequired });
  const pending = async (checks: unknown[]) => (await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ checks })).run }))?.pendingRequired;
  assert.deepEqual(await pending([run("gate", null, { minute: 10, isRequired: true }), run("suite", null, { minute: 11, isRequired: false }), run("lint", "SUCCESS", { minute: 12, isRequired: true })]), ["gate"], "a required check with no conclusion is pending; one that is not required, or has passed, is not");
  assert.deepEqual(await pending([run("gate", "CANCELLED", { minute: 10, isRequired: true }), run("lint", "STALE", { minute: 11, isRequired: true }), run("docs", "SKIPPED", { minute: 12, isRequired: true }), run("types", "NEUTRAL", { minute: 13, isRequired: true })]), ["gate", "lint"], "GitHub holds a merge on a cancelled or stale required check, and not on a skipped or neutral one");
  assert.deepEqual(await pending([run("gate", "FAILURE", { minute: 10, isRequired: true })]), [], "a failure is red, which `failing` says, and not pending");
  assert.deepEqual(await pending([run("gate", "FAILURE", { minute: 10, isRequired: true }), run("gate", null, { minute: 20, isRequired: true })]), ["gate"], "a rerun that is under way replaces the failure it re-runs");
  assert.deepEqual(await pending([run("gate", null, { minute: 10, isRequired: true }), run("gate", "SUCCESS", { minute: 20, isRequired: true })]), [], "and a run that finished after it replaces one still shown running");
  assert.deepEqual(await pending([run("suite", null, { minute: 10, isRequired: false }), run("lint", "SUCCESS", { minute: 11, isRequired: false }), run("docs", "CANCELLED", { minute: 12, isRequired: false })]), ["suite", "docs"], "with no required check every check counts, as it does for the red ones");
  assert.deepEqual(await pending([{ __typename: "StatusContext", context: "netlify", state: "PENDING", createdAt: at(5), isRequired: true }, { __typename: "StatusContext", context: "audit", state: "SUCCESS", createdAt: at(5), isRequired: true }]), ["netlify"], "a commit status is pending while it says so");
  assert.deepEqual(await pending([]), [], "a head with no checks has none pending");
});

test("A11-179: the pull request's body is read, for the `Blocked-by:` line that names the ticket owning what it waits on", async () => {
  const read = async (body: string | undefined) => (await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ body })).run }));
  assert.equal((await read("Refs A11-179\n\nBlocked-by: A11-127"))?.body, "Refs A11-179\n\nBlocked-by: A11-127");
  assert.equal((await read(undefined))?.body, "", "a body GitHub does not give is empty");
});

test("HEY-369: when the body was last edited is read, null for never, and left out when the answer does not carry the field", async () => {
  const read = async (lastEditedAt: string | null | undefined) => await readPullFeedback(URL, "me", { snapshots: answering({ ...pullWith(), lastEditedAt }).run });
  assert.equal((await read(at(5)))?.bodyEditedAt, ms(5));
  assert.equal((await read(null))?.bodyEditedAt, null);
  assert.equal(Object.hasOwn(await read(undefined) ?? {}, "bodyEditedAt"), false);
});

test("HEY-369: a pull request from a fork is marked, and one of the repository's own is not", async () => {
  const read = async (pull: Record<string, unknown>) => await readPullFeedback(URL, "me", { snapshots: answering(pull).run });
  assert.equal((await read({ ...pullWith(), isCrossRepository: true }))?.fromFork, true);
  assert.equal(Object.hasOwn(await read({ ...pullWith(), isCrossRepository: false }) ?? {}, "fromFork"), false);
});

test("A11-291: `armed` says whether auto-merge is on for the pull request, and is left out when the answer does not carry the field", async () => {
  const armedOf = async (autoMergeRequest: { enabledAt: string } | null | undefined) => (await readPullFeedback(URL, "worker-bot", { snapshots: answering(pullWith({ autoMergeRequest })).run }));
  assert.equal((await armedOf({ enabledAt: at(5) }))?.armed, true, "auto-merge is enabled");
  assert.equal((await armedOf(null))?.armed, false, "GitHub answers null for a pull request with auto-merge off");
  assert.equal(Object.hasOwn(await armedOf(undefined) ?? {}, "armed"), false, "an answer without the field is the host not saying, which is not 'off'");
});

const RUN_URL = (run: number, job: number) => `https://github.com/a11ign/announcement-emulator/actions/runs/${run}/job/${job}`;
const gateRun = (conclusion: string | null, run: number, { minute, isRequired = true, name = "gate" }: { minute: number; isRequired?: boolean; name?: string }) => ({ __typename: "CheckRun", name, conclusion, completedAt: at(minute), detailsUrl: RUN_URL(run, run + 1), isRequired });

test("A11-342: BLOCKED reads as blocked, and CLEAN, BEHIND and a pull request still being computed as not", async () => {
  const blockedOf = async (mergeStateStatus: string) => (await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ mergeStateStatus })).run }))?.blocked;
  assert.deepEqual(await Promise.all(["BLOCKED", "CLEAN", "BEHIND", "DIRTY", "UNKNOWN"].map(blockedOf)), [true, false, false, false, false]);
});

test("A11-342: a required check whose runs on the head are one green and one cancelled lists the cancelled run, which the other run's green does not excuse", async () => {
  const read = await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ mergeStateStatus: "BLOCKED", checks: [gateRun("SUCCESS", 40438392487, { minute: 30 }), gateRun("CANCELLED", 40438392613, { minute: 31 })] })).run });
  assert.deepEqual(read?.cancelledRequired, [{ name: "gate", detailsUrl: RUN_URL(40438392613, 40438392614) }], "only the cancelled run is listed, with the address of its job");
  assert.deepEqual([read?.blocked, read?.failing, read?.pendingRequired], [true, [], ["gate"]], "it is not a failure; it is a required check that has not passed");
});

test("A11-342: a required run that failed or is still running, beside a cancelled one, leaves the list empty: the pull request waits on something else", async () => {
  const listed = async (checks: unknown[]) => (await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ mergeStateStatus: "BLOCKED", checks })).run }))?.cancelledRequired;
  assert.deepEqual(await listed([gateRun("CANCELLED", 1, { minute: 30 }), gateRun("FAILURE", 3, { minute: 31, name: "suite" })]), [], "a red required check");
  assert.deepEqual(await listed([gateRun("CANCELLED", 1, { minute: 30 }), gateRun(null, 3, { minute: 31, name: "suite" })]), [], "a required check still running");
  assert.deepEqual(await listed([gateRun("CANCELLED", 1, { minute: 30 }), { __typename: "StatusContext", context: "netlify", state: "PENDING", createdAt: at(32), isRequired: true }]), [], "a required commit status that has not passed");
  assert.deepEqual(await listed([gateRun("CANCELLED", 1, { minute: 30, isRequired: false }), gateRun("SUCCESS", 3, { minute: 31 })]), [], "a cancelled run of a check that is not required blocks nothing");
  assert.deepEqual(await listed([gateRun("SUCCESS", 1, { minute: 30 }), gateRun("SKIPPED", 3, { minute: 31, name: "docs" }), gateRun("NEUTRAL", 5, { minute: 32, name: "types" })]), [], "all green, skipped and neutral: nothing is cancelled");
});

test("A11-342: a rollup cut at 100 entries says nothing is only cancelled, since a red or running required run may be past the cut", async () => {
  const pull = pullWith({ mergeStateStatus: "BLOCKED", checks: [gateRun("SUCCESS", 1, { minute: 30 }), gateRun("CANCELLED", 3, { minute: 31 })] });
  const cut = ({ hasNextPage }: { hasNextPage: boolean }) => ({ ...pull, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage }, nodes: pull.commits.nodes[0].commit.statusCheckRollup.contexts.nodes } } } }] } });
  assert.deepEqual((await readPullFeedback(URL, "me", { snapshots: answering(cut({ hasNextPage: false })).run }))?.cancelledRequired?.map(({ name }) => name), ["gate"]);
  assert.deepEqual((await readPullFeedback(URL, "me", { snapshots: answering(cut({ hasNextPage: true })).run }))?.cancelledRequired, []);
});

/**
 * The feedback read of a pull request in a repository that is `private` and holds the merge bot on its default branch (`bot`) or on the pull request's head (`headBot`) or not; the snapshots it is read from are returned beside it.
 * @param repository the repository's flags, and where its merge bot is
 * @param repository.isPrivate whether the repository is private
 * @param repository.bot the merge bot's file on the default branch, or none
 * @param repository.headBot the merge bot's file on the pull request's head, or none
 * @param checks the check runs and statuses the head's rollup holds
 * @param options the read's options
 * @param options.hasNextPage whether the rollup has more pages than the one read
 */
const readInRepository = async (repository: { isPrivate?: boolean; bot?: unknown; headBot?: unknown }, checks: unknown[], { hasNextPage = false }: { hasNextPage?: boolean } = {}) => {
  const pull = pullWith({ checks, head: "b".repeat(40) });
  pull.commits.nodes[0].commit.statusCheckRollup.contexts = { pageInfo: { hasNextPage }, nodes: checks } as never;
  const snapshots = snapshotsHolding(pull, { flow: { private: repository.isPrivate === true, mergeBot: repository.bot !== null && repository.bot !== undefined }, headBots: repository.headBot === null || repository.headBot === undefined ? {} : { [`806@${"b".repeat(40)}`]: true } });
  return Object.assign((await readPullFeedback(URL, "me", { snapshots })) ?? {}, { snapshots }) as NonNullable<Awaited<ReturnType<typeof readPullFeedback>>> & { snapshots: typeof snapshots };
};
const check = (name: string, conclusion: string | null, { minute, isRequired = false }: { minute: number; isRequired?: boolean }) => ({ __typename: "CheckRun", name, conclusion, completedAt: at(minute), isRequired });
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
    assert.deepEqual((await readInRepository(repository, checks))?.failing, ["capture"], JSON.stringify(repository));
  }
  const ruleset = await readInRepository(MERGE_BOT, [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20, isRequired: true })]);
  assert.deepEqual(ruleset?.failing, ["capture"], "GitHub names capture required: that is the condition, not gate");
});

test("A11-341: a rollup of more than one page is not read in full, so `gate` is not taken as the one required check: the checks seen count as before", async () => {
  const checks = [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })];
  assert.deepEqual((await readInRepository(MERGE_BOT, checks, { hasNextPage: true }))?.failing, ["capture"]);
  assert.deepEqual((await readInRepository(MERGE_BOT, checks, { hasNextPage: false }))?.failing, []);
});

test("A11-344: the pull request that adds the merge bot waits on `gate` alone: the default branch has none, its head holds it", async () => {
  const checks = [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })];
  const adding = await readInRepository({ isPrivate: true, bot: null, headBot: { __typename: "Blob" } }, checks);
  assert.deepEqual([adding?.failing, adding?.failedAt, adding?.pendingRequired], [[], null, []], "gate is green: capture opens no feedback round");
  assert.deepEqual(adding?.failures.map(({ name }) => name), ["capture"], "it is still listed");
  assert.deepEqual((await readInRepository({ isPrivate: true, bot: null, headBot: { __typename: "Blob" } }, [check("gate", "FAILURE", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })]))?.failing, ["gate"], "a red gate reads red");
});

test("A11-344: a private repository with the bot on neither its default branch nor its head, and a public one whose head holds it, count every check as before", async () => {
  const checks = [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })];
  for (const repository of [{ isPrivate: true, bot: null, headBot: null }, { isPrivate: false, bot: null, headBot: { __typename: "Blob" } }]) {
    assert.deepEqual((await readInRepository(repository, checks))?.failing, ["capture"], JSON.stringify(repository));
  }
});

test("A11-344: the head's file is asked only for a private repository without the bot on its default branch, whose pull request has no required check, and once for that head", async () => {
  const checks = [check("gate", "SUCCESS", { minute: 10 }), check("capture", "FAILURE", { minute: 20 })];
  assert.deepEqual((await readInRepository({ isPrivate: true, bot: null }, checks)).snapshots.reads.heads, [`806@${"b".repeat(40)}`]);
  assert.deepEqual((await readInRepository(MERGE_BOT, checks)).snapshots.reads.heads, [], "the default branch holds the bot: the head is not asked");
  assert.deepEqual((await readInRepository({ isPrivate: false, bot: null }, checks)).snapshots.reads.heads, [], "a public repository has no merge bot flow");
  assert.deepEqual((await readInRepository({ isPrivate: true, bot: null }, [check("gate", "SUCCESS", { minute: 10, isRequired: true })])).snapshots.reads.heads, [], "a required check decides: the head is not asked");
  assert.deepEqual((await readInRepository({ isPrivate: true, bot: null }, checks, { hasNextPage: true })).snapshots.reads.heads, [], "a rollup cut at a page counts the checks seen: the head is not asked");
});

/** The address of job `job` of run `run`, and a check run in progress there. */
const jobUrl = (run: number, job: number) => `https://github.com/netboxlabs/nbl-ui-netbox/actions/runs/${run}/job/${job}`;
const inProgress = (name: string, run: number, job: number) => ({ __typename: "CheckRun", name, status: "IN_PROGRESS", conclusion: null, startedAt: at(1), detailsUrl: jobUrl(run, job) });
const REQUIRES_GATE = { branchProtectionRule: { requiredStatusChecks: [{ context: "gate" }] } };
/** The pull request with `checks` on its head, whose base has the rules `baseRef`. */
const requiring = (checks: unknown[], baseRef: unknown = REQUIRES_GATE) => ({ ...pullWith({ checks }), baseRef });

test("HEY-278: on a first attempt the required gate has no check run yet, so every check in progress is listed, with its start and its job, and a queued one is not", async () => {
  const queued = { ...inProgress("suite", 5, 3), status: "QUEUED" };
  assert.deepEqual((await readPullFeedback(URL, "me", { snapshots: answering(requiring([inProgress("ui", 5, 2), queued, { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: jobUrl(5, 4) }])).run }))?.running,
    [{ name: "ui", startedAt: ms(1), detailsUrl: jobUrl(5, 2) }]);
});

test("HEY-278: on a rerun the cancelled gate of the attempt before brings in the jobs of its run, and no other workflow's", async () => {
  const gate = { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED", isRequired: true, detailsUrl: jobUrl(5, 9) };
  assert.deepEqual((await readPullFeedback(URL, "me", { snapshots: answering(requiring([gate, inProgress("ui", 5, 12), inProgress("preview", 6, 1)])).run }))?.running?.map(({ name }) => name), ["ui"]);
});

test("HEY-278: a required check that has not come to the head makes every check in progress count, though another required one is there", async () => {
  const baseRef = { branchProtectionRule: { requiredStatusChecks: [{ context: "gate" }, { context: "title" }] } };
  const title = { __typename: "CheckRun", name: "title", status: "COMPLETED", conclusion: "SUCCESS", isRequired: true, detailsUrl: jobUrl(6, 1) };
  assert.deepEqual((await readPullFeedback(URL, "me", { snapshots: answering(requiring([title, inProgress("ui", 5, 2)], baseRef)).run }))?.running?.map(({ name }) => name), ["ui"]);
});

test("HEY-278: a cancelled check is listed for each run whose newest attempt of it was cancelled, required or not, whatever another run came to", async () => {
  const check = (name: string, conclusion: string, [run, job]: number[]) => ({ __typename: "CheckRun", name, conclusion, completedAt: at(job), isRequired: false, detailsUrl: jobUrl(run, job) });
  const checks = [check("bench", "CANCELLED", [5, 1]), check("ui", "CANCELLED", [5, 2]), check("ui", "SUCCESS", [5, 3]), check("ui", "CANCELLED", [6, 4]), check("lint", "FAILURE", [5, 5])];
  const read = await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ checks })).run });
  assert.deepEqual(read?.cancelled, [{ name: "bench", detailsUrl: jobUrl(5, 1) }, { name: "ui", detailsUrl: jobUrl(6, 4) }]);
});

const BOARD_APP = "atomaut-scheduler[bot]";

/**
 * An author as GraphQL answers: an App is a `Bot` under its bare name, a person a `User`.
 * @param login the login GraphQL gives the author
 */
const bot = (login: string) => ({ login, __typename: "Bot" });
const user = (login: string) => ({ login, __typename: "User" });
const reviewAtHead = (state: string, author: { login: string; __typename: string }) => ({ state, submittedAt: at(30), author, commit: { oid: "h2" } });

test("HEY-352: what the board's own App posted is no feedback, though gh names it with [bot] and GraphQL without", async () => {
  const board = bot("atomaut-scheduler");
  const own = await readPullFeedback(URL, BOARD_APP, { snapshots: answering(pullWith({
    reviews: [{ state: "COMMENTED", submittedAt: at(5), author: board }],
    comments: [{ createdAt: at(10), author: board }],
    threads: [{ createdAt: at(20), author: board }],
  })).run });
  assert.deepEqual([own?.feedbackAt, own?.authors], [null, []]);
});

test("HEY-352: a request by another App under the board's newer record is still the feedback", async () => {
  const read = await readPullFeedback(URL, BOARD_APP, { snapshots: answering(pullWith({ comments: [
    { createdAt: at(10), body: "<!-- dependabot-auto:red -->", author: bot("octo-sts") },
    { createdAt: at(20), body: "rereview: still not convinced", author: bot("atomaut-scheduler") },
  ] })).run });
  assert.deepEqual([read?.feedbackAt, read?.authors], [ms(10), ["octo-sts"]]);
});

test("HEY-352: a person who holds the App's bare name is not the App", async () => {
  const read = await readPullFeedback(URL, BOARD_APP, { snapshots: answering(pullWith({ comments: [{ createdAt: at(10), author: user("atomaut-scheduler") }] })).run });
  assert.deepEqual([read?.feedbackAt, read?.authors], [ms(10), ["atomaut-scheduler"]]);
});

test("HEY-352: an ignored App is left out under either spelling when it is named with [bot], and by its bare name as before", async () => {
  const authorsLeft = async (ignored: string, author: { login: string; __typename: string }) =>
    (await readPullFeedback(URL, "me", { snapshots: answering(pullWith({ comments: [{ createdAt: at(10), author }] })).run, alsoIgnore: [ignored] }))?.authors;
  assert.deepEqual(await authorsLeft("a11ign-reviewer[bot]", bot("a11ign-reviewer")), []);
  assert.deepEqual(await authorsLeft("a11ign-reviewer[bot]", bot("a11ign-reviewer[bot]")), []);
  assert.deepEqual(await authorsLeft("a11ign-reviewer", bot("a11ign-reviewer")), []);
});

test("HEY-352: the board's App rules on no head, and an ignored reviewer App's verdict still counts", async () => {
  const read = async (login: string) => (await readPullFeedback(URL, BOARD_APP, { snapshots: answering(pullWith({ head: "h2", reviews: [reviewAtHead("APPROVED", bot(login))] })).run, alsoIgnore: ["a11ign-reviewer[bot]"] }));
  const own = await read("atomaut-scheduler");
  assert.deepEqual([own?.approvedAtHead, own?.verdictAtHead], [false, null]);
  const reviewers = await read("a11ign-reviewer");
  assert.deepEqual([reviewers?.approvedAtHead, reviewers?.verdictAtHead], [false, "approved"]);
});
