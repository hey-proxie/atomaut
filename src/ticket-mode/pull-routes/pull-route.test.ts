import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { createFakeCodeHost, type FakePull, queueFailureKey } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { holdDecisions, releaseDecisions } from "../decisions/decisions-lock.ts";
import { ANSWER_CHARS } from "../pool/pool-answer/answer-refusals.ts";
import { bodyDigest } from "../pool-reviewers/body-digest.ts";
import { keepUnacquired } from "../unacquired-jobs/store.ts";
import type { ErrorBody, PullRouteDependencies } from "./index.types.ts";
import type { ReviewGateField } from "./pull-review-route.types.ts";
import { carryOverText, pullRefOf, pullRoute } from "./pull-route.ts";
import type { BoardOptions, CloseCall, OverlappingField, PaperworkHoldField, QueueRecordAnswer, RecordedRemovalFile, UncheckedSinceRecord, UrlField, WaitsForRunnerField } from "./pull-route.types.ts";
import type { QueueRunAnswer } from "./queue-run.types.ts";

const NOW = new Date(2026, 11, 4, 12).getTime();
const REPOSITORY = "a11ign/lab";
const URL = `https://github.com/${REPOSITORY}/pull/7`;
const SUCCESSOR = `https://github.com/${REPOSITORY}/pull/9`;
const DECIDED = "## Problem\n\nSuperseded.\n\n## Decisions (the chairman, 2026-12-04)\n\n* **Decision:** Close a11ign/lab#7: superseded by a11ign/lab#9\n";
const SHA = (digit: string) => digit.repeat(40);
const WORK = { branch: "scratch/a11-477-close-check", commits: [{ sha: SHA("1"), subject: "feat: one" }, { sha: SHA("2"), subject: "test: two" }], files: ["scratch/a11-477.md", "src/a.ts"] };

/** A board whose pull request 7 the queue removed for `reason`, and the record read with `query`; `readable` is whether the host can read the queue run. */
async function ejected(query: Record<string, string>, { reason = "failed_checks", readable = true } = {}) {
  const queueRemoval = { at: "2026-12-25T06:12:23Z", reason, by: null, headMoved: false, groupCommit: GROUP };
  const { host, deps } = board({ pull: { record: { queueRemoval } } });
  if (readable) host.queues.failures.set(queueFailureKey(URL, GROUP), { runId: 9, runUrl: RUN_URL, jobs: [jobOf("lint", 1), jobOf("gate", 2)] });
  host.checksAndClaims.logs.set(`${RUN_URL}/job/1`, LINT_LOG);
  const [, answer] = present(await pullRoute(deps, "GET", { path: "/api/pulls/record", body: {}, query: new URLSearchParams({ pull: "lab#7", ...query }) }), "the record answer for pull lab#7");
  return { answer: answer as QueueRunAnswer, host };
}

/**
 * A fake tracker holding A11-1 with the `description`, a fake code host holding pull request 7 of `a11ign/lab` open with `WORK` (with the `pull` fields laid over it), and the route over them.
 * @param options what the board is built from
 * @param options.description the text of the ticket's description
 * @param options.source the tracker operations to replace in the fake tracker
 * @param options.pull the fields laid over pull request 7
 */
function board({ description = DECIDED, source = {}, pull = {} }: BoardOptions = {}) {
  const tracker = createFakeTracker([fakeTicket("A11-1", { description })]);
  const host = createFakeCodeHost();
  host.seedPull(REPOSITORY, 7, { head: SHA("2"), files: WORK.files, closedWork: WORK, ...pull });
  host.seedPull(REPOSITORY, 9, { files: ["src/a.ts"] });
  const dependencies: PullRouteDependencies = { source: { ...tracker, ...source }, now: () => NOW, codeHost: host, repositories: async () => [REPOSITORY, "a11ign/agent-org"] };
  const held = async (): Promise<string> => {
    const ticket = await tracker.read("A11-1");
    return ticket?.description ?? "";
  };
  const close = async (body: Record<string, unknown>) => present(await pullRoute(dependencies, "POST", { path: "/api/pulls/close", body, query: new URLSearchParams() }), "the answer to the pull close request");
  const read = async (pull: string) => present(await pullRoute(dependencies, "GET", { path: "/api/pulls/record", body: {}, query: new URLSearchParams({ pull }) }), "the record answer for the pull asked for");
  return { tracker, host, deps: dependencies, held, close, read };
}

const CLOSE = { pull: "lab#7", key: "A11-1", successor: "a11ign/lab#9", confirm: true };

test("A11-477 refusal: a ticket whose Decisions do not decide to close the pull request is a 409, and nothing is read of it, written or closed", async () => {
  const { host, held, close } = board({ description: "## Decisions (the chairman, 2026-12-04)\n\n* **Decision:** Keep a11ign/lab#7 open.\n" });
  const before = await held();
  assert.deepEqual(await close(CLOSE), [409, { error: "A11-1's Decisions record no decision to close a11ign/lab#7: record one first, for example with add_decision \"Close a11ign/lab#7: superseded by …\", then call close_pr again" }]);
  assert.deepEqual(host.calls, [], "the pull request is not read, listed or closed");
  assert.equal(await held(), before, "the description is unchanged");
  assert.equal(host.pullAt(URL)?.state, "open");
});

test("A11-477 full close: the carry-over is in the ticket's Decisions BEFORE the close, and the pull request is closed with a comment naming the key, the heading, the successor and the branch", async () => {
  const { host, held, close } = board();
  const original = host.closePull;
  let atClose = "";
  host.closePull = async (url, comment) => { atClose = await held(); return original(url, comment); };
  const [status, answer] = await close(CLOSE);
  const heading = "## Decisions (Fake Person, 2026-12-04)";
  assert.deepEqual([status, answer], [200, { url: URL, key: "A11-1", heading, branch: WORK.branch, commits: 2, files: 2, filesComplete: true, successor: SUCCESSOR }]);
  const carryOver = `Closing ${URL} unmerged. Carry-over, the work only its branch \`${WORK.branch}\` has over \`main\` at 2222222: 2 commits (1111111 feat: one; 2222222 test: two) changing 2 files (scratch/a11-477.md, src/a.ts). `
    + `Compare: https://github.com/${REPOSITORY}/compare/main...${SHA("2")}. The branch is left in place.`;
  assert.ok(atClose.endsWith(`${heading}\n\n* **Decision:** ${carryOver}\n`), `the carry-over was recorded before the close:\n${atClose}`);
  assert.equal(await held(), atClose, "and nothing else was written");
  assert.deepEqual(host.closes.closed, [{ url: URL, comment: `Closed unmerged by atomaut, as decided in A11-1: "Close a11ign/lab#7: superseded by a11ign/lab#9". The work only this branch held (2 commits, 2 files) is carried over in A11-1's Decisions under "${heading}", `
    + `and continues in ${SUCCESSOR}. The branch \`${WORK.branch}\` is left in place.` }]);
  assert.deepEqual(host.calls, [`readPullRecord ${URL}`, `readOpenWork ${URL}`, `closePull ${URL}`], "the pull request is read, its work listed, then closed: no call deletes a branch");
});

test("A11-477: a close without confirm: true, without a key, or with a reference that names no pull request is a 400, and nothing is read", async () => {
  const { host, close } = board();
  assert.deepEqual(await close({ ...CLOSE, confirm: undefined }), [400, { error: "refused: closing a pull request needs confirm: true, so it is never done by a default or a guess" }]);
  const [keyStatus] = await close({ ...CLOSE, key: "not a key" });
  assert.equal(keyStatus, 400);
  const [, pullAnswer] = await close({ ...CLOSE, pull: "#7" });
  assert.match(String((pullAnswer as ErrorBody).error), /^pull must be a pull request's address/);
  const [, successorAnswer] = await close({ ...CLOSE, successor: "nope#9" });
  assert.match(String((successorAnswer as ErrorBody).error), /^successor: no repository of the board is named nope/);
  assert.deepEqual(host.calls, []);
});

testEach("A11-477: a pull request that is not open, or whose work list the host cannot read, is refused, and nothing is recorded or closed: a pull request is never closed without a listed carry-over", [
  { name: "already closed", pull: { state: "closed" } satisfies Partial<FakePull>, said: [409, { error: "a11ign/lab#7 is already closed: nothing was recorded or closed" }] },
  { name: "no work list", pull: { closedWork: null } satisfies Partial<FakePull>, said: [503, { error: "could not list what a11ign/lab#7 holds: nothing was recorded or closed" }] },
], async ({ pull, said }) => {
  const { host, held, close } = board({ pull });
  assert.deepEqual(await close(CLOSE), said);
  assert.deepEqual([await held(), host.closes.closed], [DECIDED, []]);
});

test("A11-477: a carry-over the tracker will not write, or a ticket whose Decisions another write holds, closes nothing", async () => {
  const refusing = board({ source: { updateTicketText: async () => { throw new Error("Linear is down"); } } });
  assert.deepEqual(await refusing.close(CLOSE), [502, { error: "A11-1's Decisions could not be written (Linear is down): nothing was recorded" }]);
  assert.deepEqual(refusing.host.closes.closed, []);
  const busy = board();
  assert.ok(holdDecisions("A11-1"));
  await assertCloseRefusedWhileDecisionsHeld(busy.close);
  assert.deepEqual(busy.host.closes.closed, []);
});

async function assertCloseRefusedWhileDecisionsHeld(close: CloseCall): Promise<void> {
  try {
    const [status] = await close(CLOSE);
    assert.equal(status, 409);
  } finally {
    releaseDecisions("A11-1");
  }
}

test("A11-477: a close the host refuses is a 502 that says the carry-over was recorded, and under which heading", async () => {
  const { host, held, close } = board();
  host.closes.refusals.set(URL, "Resource not accessible by integration (HTTP 403)");
  assert.deepEqual(await close(CLOSE), [502, { error: "the carry-over was recorded in A11-1's Decisions under \"## Decisions (Fake Person, 2026-12-04)\", but the code host did not close a11ign/lab#7: Resource not accessible by integration (HTTP 403)" }]);
  assert.match(await held(), /Carry-over, the work only its branch/);
});

test("A11-477: a ticket the tracker lacks is a 404, and a code host or a tracker without the operation is a 400 that names it", async () => {
  const { close } = board();
  assert.deepEqual(await close({ ...CLOSE, key: "A11-2" }), [404, { error: "the tracker has no ticket A11-2: nothing was closed" }]);
  const noWork = board();
  noWork.deps.codeHost.readOpenWork = undefined;
  assert.deepEqual(await noWork.close(CLOSE), [400, { error: "this instance's code host cannot readOpenWork (code host contract 4.4): nothing was recorded or closed" }]);
  const noText = board({ source: { updateTicketText: undefined } });
  assert.deepEqual(await noText.close(CLOSE), [400, { error: "this instance's tracker cannot edit a ticket's text, so the carry-over cannot be recorded: nothing was closed" }]);
});

test("A11-477: a pull request whose commits are all on its base records that it held nothing", async () => {
  const { host, held, close } = board();
  present(host.pullAt(URL), "the pull request at the fixture url").closedWork = { branch: WORK.branch, commits: [], files: [] };
  const [status] = await close(CLOSE);
  assert.equal(status, 200);
  assert.match(await held(), /\* \*\*Decision:\*\* Closing https:\/\/github\.com\/a11ign\/lab\/pull\/7 unmerged\. Carry-over: none, every commit is on `main`\. The branch `scratch\/a11-477-close-check` is left in place\.\n$/);
});

test("A11-477: a carry-over too long for a Decisions entry is cut by whole items, files first, and keeps the compare link that holds them all", () => {
  const pull = { url: URL, repository: REPOSITORY, number: 7, short: "a11ign/lab#7" };
  const commits = Array.from({ length: 60 }, (_, at) => ({ sha: String(at).padStart(40, "c"), subject: `feat: commit number ${at} ${"x".repeat(60)}` }));
  const files = Array.from({ length: 300 }, (_, at) => `src/a/long/path/to/file-${at}.ts`);
  const text = carryOverText({ number: 7, url: URL, base: "main", branch: "b", head: SHA("f"), commits, files, filesComplete: false }, pull);
  assert.ok(text.length <= ANSWER_CHARS, `${text.length} characters`);
  assert.match(text, /changing 300 files \(and 300 more\) \(the host listed part of the files\)\./, "every file is cut before a commit is");
  assert.match(text, /60 commits \(c{7} feat: commit number 0 x+; .*; and \d+ more\)/);
  assert.ok(text.endsWith(`Compare: https://github.com/${REPOSITORY}/compare/main...${SHA("f")}. The branch is left in place.`));
});

testEach("a bare repo#n is resolved against the board's repositories by the name after the slash", [
  { name: "one match", ref: "lab#7", repositories: ["a11ign/lab", "a11ign/agent-org"], said: { pull: { url: URL, repository: REPOSITORY, number: 7, short: "a11ign/lab#7" } } },
  { name: "an address", ref: `${URL}/`, repositories: [], said: { pull: { url: URL, repository: REPOSITORY, number: 7, short: "a11ign/lab#7" } } },
  { name: "owner/repo#n", ref: " a11ign/lab#007 ", repositories: [], said: { pull: { url: URL, repository: REPOSITORY, number: 7, short: "a11ign/lab#7" } } },
  { name: "none", ref: "nope#7", repositories: ["a11ign/lab"], said: { error: "no repository of the board is named nope (the board's repositories are a11ign/lab): name it as owner/repo#7" } },
  { name: "several", ref: "lab#7", repositories: ["a11ign/lab", "other/lab"], said: { error: "lab names 2 of the board's repositories (a11ign/lab, other/lab): name it as owner/repo#7" } },
], ({ ref, repositories, said }) => {
  assert.deepEqual(pullRefOf(ref, repositories), said);
});

test("A11-477: the read route answers the record, a 400 for a bad reference or a host without the read, and a 503 for one it cannot read", async () => {
  const { host, read, deps } = board();
  const [status, record] = await read("lab#7");
  assert.equal(status, 200);
  assert.deepEqual([(record as UrlField).url, (record as OverlappingField).overlapping.map(({ url }) => url)], [URL, [SUCCESSOR]], "pull request 9 changes src/a.ts too");
  const [badStatus] = await read("7");
  assert.equal(badStatus, 400);
  present(host.pullAt(URL), "the pull request at the fixture url").record = null;
  assert.deepEqual(await read(URL), [503, { error: "could not read a11ign/lab#7 from the code host: it may not exist, or the host did not answer" }]);
  deps.codeHost.readPullRecord = undefined;
  assert.deepEqual(await read(URL), [400, { error: "this instance's code host cannot read a pull request in full (its plugin does not implement readPullRecord, code host contract 4.4)" }]);
});

test("A11-477: any other request is not the pull route's", async () => {
  const { deps } = board();
  assert.equal(await pullRoute(deps, "POST", { path: "/api/pulls/record", body: {}, query: new URLSearchParams() }), undefined);
  assert.equal(await pullRoute(deps, "GET", { path: "/api/pulls/close", body: {}, query: new URLSearchParams() }), undefined);
  assert.equal(await pullRoute(deps, "GET", { path: "/api/pulls", body: {}, query: new URLSearchParams() }), undefined);
});

test("HEY-393: the record gives the paperwork hold at its head, says whether the description was edited since, and gives none for another head", async () => {
  const { deps, host } = board({ pull: { body: "as read" } });
  const stateDirectory = temporaryDirectory("pull-route-holds-");
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  const hold = async (head: string) => {
    const blocked = { fault: "acceptance", command: "c", reason: "r", at: NOW, misses: ["a"], body: bodyDigest("as read") };
    writeFileSync(join(stateDirectory, "tickets", "reviewers.json"), JSON.stringify({ heads: {}, started: [], resumed: [], reposts: { [`${URL}@${head}`]: { attempts: 0, blocked } } }));
    const [, record] = present(await pullRoute({ ...deps, stateDir: stateDirectory }, "GET", { path: "/api/pulls/record", body: {}, query: new URLSearchParams({ pull: URL }) }), "the record answer for the fixture url");
    return (record as PaperworkHoldField).paperworkHold;
  };
  assert.deepEqual(await hold(SHA("2")), { misses: ["a"], since: NOW, edited: false });
  assert.equal(await hold(SHA("3")), undefined);
  present(host.pullAt(URL), "the pull request at the fixture url").body = "as edited";
  assert.deepEqual(await hold(SHA("2")), { misses: ["a"], since: NOW, edited: true });
});

const GATE_RED = { statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE" }] };

testEach("HEY-329: the record of an open pull request says what review would judge its checks as, from the code host's review state", [
  { name: "green", pull: { settled: true } satisfies Partial<FakePull>, said: "required checks settled green" },
  { name: "red", pull: { settled: false, view: GATE_RED } satisfies Partial<FakePull>, said: "not settled green (gate is red)" },
  { name: "cut", pull: { settled: false, view: { ...GATE_RED, checksCut: "the check list could not be read whole: HTTP 502" } } satisfies Partial<FakePull>, said: "not settled green (the check list could not be read whole: HTTP 502)" },
], async ({ pull, said }) => {
  const [status, record] = await board({ pull }).read("lab#7");
  assert.deepEqual([status, (record as ReviewGateField).reviewGate], [200, said]);
});

testEach("HEY-329: a record has no reviewGate for a pull request that is not open, or whose review state cannot be read or is of another head", [
  { name: "closed", pull: { state: "closed" } satisfies Partial<FakePull>, state: undefined },
  { name: "unread", pull: {} satisfies Partial<FakePull>, state: async () => null },
  { name: "refused", pull: {} satisfies Partial<FakePull>, state: async () => { throw new Error("the gate does not load"); } },
  { name: "another head", pull: {} satisfies Partial<FakePull>, state: async () => ({ head: SHA("9"), trust: "inside" as const, reviews: [], settled: true, view: {} }) },
], async ({ pull, state }) => {
  const { host, read } = board({ pull });
  if (state !== undefined) host.readReviewState = state;
  const [status, record] = await read("lab#7");
  assert.deepEqual([status, "reviewGate" in (record as object)], [200, false]);
});

test("HEY-394: the record says what a run of its head waits for from GitHub, and nothing for another head", async () => {
  const stateDirectory = temporaryDirectory("pull-route-waits-");
  const host = createFakeCodeHost();
  const { url } = host.seedPull("a11ign/agent-org", 9, { head: "h1" });
  keepUnacquired(stateDirectory, "a11ign/agent-org#5", {
    repository: "a11ign/agent-org", runId: 5, pull: url, workflow: "ci", head: "h1", jobs: ["demo"], hidden: ["demo"], mac: true, tries: 2, view: { state: "waiting", try: 3, at: Date.parse("2026-12-25T05:20:00Z") },
  });
  const dependencies = { source: {} as never, now: () => 0, codeHost: host, repositories: async () => [], stateDir: stateDirectory };
  const read = async () => {
    const [, record] = present(await pullRoute(dependencies, "GET", { path: "/api/pulls/record", body: {}, query: new URLSearchParams({ pull: url }) }), "the record answer for the pull at url");
    return (record as WaitsForRunnerField).waitsForRunner;
  };
  assert.equal(await read(), "waits for a Mac from GitHub, try 3 of 8, next at 05:20Z");
  present(host.pullAt(url), "the pull request at the url").head = "h2";
  assert.equal(await read(), undefined);
});

const GROUP = SHA("3");
const RUN_URL = `https://github.com/${REPOSITORY}/actions/runs/9`;
const jobOf = (name: string, id: number) => ({ name, step: null, detailsUrl: `${RUN_URL}/job/${id}` });
/** The first lines of #2777's `lint` job, as recorded. */
const LINT_LOG = readFileSync(new globalThis.URL("../../../plugins/github/pulls/unqueued/recorded-2777-lint.log", import.meta.url), "utf8");

test("HEY-396: queue=1 names the queue run's failed jobs, without the roll-up gate, and reads no log", async () => {
  const { answer } = await ejected({ queue: "1" });
  assert.deepEqual(answer.queueRun, { runUrl: RUN_URL, jobs: ["lint"], builtHead: null });
});

test("HEY-396: queue=1 with failures=1 adds the first error lines of the queue run's job", async () => {
  const { answer } = await ejected({ queue: "1", failures: "1" });
  assert.match(present(present(answer.queueRun, "the queue run in the answer").failures, "the failure lines of the queue run")[0].excerpt ?? "", /Missing the separator argument/);
});

test("HEY-396: a queue run that cannot be read is null, never an empty list", async () => {
  const { answer } = await ejected({ queue: "1" }, { readable: false });
  assert.equal(answer.queueRun, null);
});

test("HEY-396: the queue run is not read without queue=1, as arm polls the record, nor for a removal that was no failed check", async () => {
  for (const { answer, host } of [await ejected({}), await ejected({ queue: "1" }, { reason: "manual" })]) {
    assert.ok(!("queueRun" in answer));
    assert.ok(host.calls.every((call) => !call.startsWith("readQueueFailure")));
  }
});

/** #2777 at 06:31Z, recorded. */
const LATER = JSON.parse(readFileSync(new globalThis.URL("../../../plugins/github/pulls/unqueued/recorded-2777-0631.json", import.meta.url), "utf8")) as RecordedRemovalFile;

test("HEY-396 (b): queue=1 says which head the queue run built, which is not the head pushed since", async () => {
  const { oid: group, parents } = LATER.removal.beforeCommit;
  const queueRemoval = { at: "2026-12-25T06:31:50Z", reason: "failed_checks", by: null, headMoved: false, groupCommit: group };
  const { host, deps } = board({ pull: { head: LATER.headCommit.oid, record: { queueRemoval } } });
  host.queues.failures.set(queueFailureKey(URL, group), { runId: 51_739_234_079, runUrl: RUN_URL, jobs: [jobOf("lint", 1)] });
  host.queuedHeads.set(`${URL} ${group}`, parents.nodes[1].oid);
  const [, answer] = present(await pullRoute(deps, "GET", { path: "/api/pulls/record", body: {}, query: new URLSearchParams({ pull: "lab#7", queue: "1" }) }), "the queue record answer for lab#7");
  const { head, queueRun } = answer as QueueRecordAnswer;
  assert.deepEqual([queueRun.builtHead.slice(0, 7), head.slice(0, 7)], ["9e91300", "5790189"]);
});

/** The `uncheckedSince` the record of lab#7 holds, when the board was given `uncheckedSince` to record. */
const uncheckedSinceRead = async (uncheckedSince: string) => {
  const { read } = board({ pull: { record: { uncheckedSince } } });
  const [, record] = await read("lab#7");
  return (record as UncheckedSinceRecord).uncheckedSince;
};

/** The time `minutes` before NOW, as the record writes it. */
const before = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

test("HEY-396 (a): the record says a head has had no check run only once that is over 5 minutes old", async () => {
  assert.equal(await uncheckedSinceRead(before(6)), before(6));
  assert.equal(await uncheckedSinceRead(before(4)), null);
});
