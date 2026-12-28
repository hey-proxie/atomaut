/**
 * HEY-396, end to end over fakes: the GitHub plugin's reader over a fake `gh`, the board's route, then the `check_in` tool.
 *
 * The pull request is hey-proxie/atomaut#2777, recorded from GitHub's answer to the reader's own query. Its removal and the merge group commit's checks are as recorded. It has moved on since, so only these fields are set back to their
 * 06:12Z values: `mergeQueueEntry: null`, `autoMergeRequest: null`, `reviewDecision: "APPROVED"`, and the newest `since` event the removal.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { createCodeHost } from "../../../plugins/github/code-host/code-host.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { healthOf, NOW, queueOf } from "../../mcp/board/board-cases.test.support.ts";
import { fakeBoard } from "../../mcp/board/fake-board.test.support.ts";
import type { Routes } from "../../mcp/board/fake-board.test.support.types.ts";
import { checkInTools } from "../../mcp/check-in/check-in-tool.ts";
import { fakePluginDependencies } from "../../plugins/fakes/dependencies.ts";
import type { ExecResult } from "../../plugins/manifest.ts";
import { unqueuedRoute } from "../../ticket-mode/pull-routes/unqueued-route.ts";
import type { QueueReturn } from "../../ticket-mode/queue-returns/queue-returns.types.ts";
import { changeQueueReturn } from "../../ticket-mode/queue-returns/store.ts";
import type { LaterRecording, OlderBoardReading, PullRecord, UnqueuedReading } from "./unqueued-check-in.types.ts";

const RECORDED = JSON.parse(readFileSync(new URL("../../../plugins/github/pulls/unqueued/recorded-2777.json", import.meta.url), "utf8")) as PullRecord;
/** #2777 as it stood at 06:12Z. */
const EJECTED: PullRecord = { ...RECORDED, mergeQueueEntry: null, autoMergeRequest: null, reviewDecision: "APPROVED", since: { nodes: [{ __typename: "RemovedFromMergeQueueEvent" }] } };

const REPOSITORIES = ["hey-proxie/atomaut", "hey-proxie/plugin", "hey-proxie/toolchain"];
const HEAD = "a".repeat(40);

/** #2777 at 06:31Z, recorded: its head 57901891 with no check run, and the removal whose merge group was built from 9e91300. */
const LATER = JSON.parse(readFileSync(new URL("../../../plugins/github/pulls/unqueued/recorded-2777-0631.json", import.meta.url), "utf8")) as LaterRecording;
const UNCHECKED: PullRecord = { ...EJECTED, commits: { nodes: [{ commit: LATER.headCommit }] }, removals: { nodes: [LATER.removal] } };

/** An approved pull request the queue never saw, numbered `number`, with `over` laid on it. */
const approved = (number: number, over: PullRecord = {}): PullRecord => ({
  number, url: `https://github.com/hey-proxie/atomaut/pull/${number}`, title: `pull ${number}`, isDraft: false, headRefOid: HEAD, reviewDecision: "APPROVED", autoMergeRequest: null, mergeQueueEntry: null, author: { login: "someone" },
  labels: { nodes: [] }, latestOpinionatedReviews: { nodes: [{ state: "APPROVED", commit: { oid: HEAD } }] }, removals: { nodes: [] }, since: { nodes: [{ __typename: "PullRequestCommit" }] }, ...over,
});

/** Pull requests `check_in` must not name. */
const NOT_NAMED = [
  approved(1, { mergeQueueEntry: { state: "QUEUED" } }),
  approved(2, { autoMergeRequest: { enabledAt: "2026-12-25T06:00:00Z" } }),
  approved(3, { reviewDecision: "REVIEW_REQUIRED", latestOpinionatedReviews: { nodes: [] } }),
  approved(4, { reviewDecision: "CHANGES_REQUESTED" }),
  approved(5, { reviewDecision: null, latestOpinionatedReviews: { nodes: [{ state: "APPROVED", commit: { oid: "b".repeat(40) } }] } }),
  approved(6, { reviewDecision: null, latestOpinionatedReviews: { nodes: [{ state: "APPROVED", commit: { oid: HEAD } }, { state: "CHANGES_REQUESTED", commit: { oid: HEAD } }] } }),
];

const listOf = (nodes: readonly PullRecord[], { hasNextPage = false } = {}) => ({ pullRequests: { pageInfo: { hasNextPage }, nodes } });
const many = (from: number, count: number) => listOf(Array.from({ length: count }, (_, at) => approved(from + at)));
const answered = (data: PullRecord, over: Partial<ExecResult> = {}): ExecResult => ({ status: 0, stderr: "", stdout: JSON.stringify({ data }), ...over });
const ALL_READ = answered({ r0: listOf([EJECTED, ...NOT_NAMED]), r1: listOf([]), r2: listOf([]) });

/**
 * `check_in`'s answer, called with `arguments_` at `at`, on a board of `repositories` (or an `older` one without the route) whose `gh` answers `answer`, with the `gh` calls it made.
 * @param answer what the fake `gh` answers
 * @param options the board and the call for this answer
 * @param options.repositories the repositories the board reads
 * @param options.args the arguments `check_in` is called with
 * @param options.older whether the board is an older one without the route
 * @param options.at the time the board reads
 * @param options.stateDirectory the board's state directory
 */
async function checkIn(answer: ExecResult, { repositories = REPOSITORIES, args: arguments_ = {} as Record<string, unknown>, older = false, at = NOW, stateDirectory = undefined as string | undefined } = {}) {
  const calls: string[][] = [];
  const codeHost = createCodeHost(fakePluginDependencies({ execAsync: (_file, given) => { calls.push([...given]); return Promise.resolve(answer); } }));
  const routes: Routes = {
    "GET /api/queue": queueOf([]), "GET /api/health": healthOf({}), "GET /api/session-asks": { at: NOW, asks: [] }, "GET /api/board-signals": { at: NOW, signals: [] },
    "GET /api/filings?state=held": { at: NOW, state: "held", groups: [] },
    ...(!older && { "GET /api/pulls/unqueued": () => unqueuedRoute({ codeHost, repositories: async () => repositories, now: () => at, stateDir: stateDirectory }) }),
  };
  const { text } = await checkInTools({ board: fakeBoard(routes), now: () => at })[0].call(arguments_);
  return { text, calls };
}

test("HEY-396: check_in names #2777 with failed_checks and lint, although its head is green and it was opened by a person", async () => {
  const { text } = await checkIn(ALL_READ);
  assert.ok(text.includes([
    "Approved, but neither armed nor queued (1):",
    "- hey-proxie/atomaut#2777 \"refactor(lint): turn on 7 more rules and fix what they repo…\" by DanBeckDev: taken out of the merge queue 06:12Z: failed_checks (lint)",
  ].join("\n")), text);
});

test("HEY-396: a pull request that is queued, armed, waiting for its first review or not approved is not named", async () => {
  const { text } = await checkIn(ALL_READ);
  for (const { number } of NOT_NAMED) assert.doesNotMatch(text, new RegExp(`atomaut#${number as number} `));
});

test("HEY-396: each line says whether it was never queued, the head moved, a person removed it, its jobs are unread, and whether it is a draft or held; with no review required an approval at the head counts", async () => {
  const removed = (number: number, event: PullRecord, since: string) => approved(number, { removals: { nodes: [{ createdAt: "2026-12-25T05:00:00Z", actor: { login: "github-merge-queue" }, ...event }] }, since: { nodes: [{ __typename: since }] } });
  const rows = [
    approved(10, { isDraft: true, labels: { nodes: [{ name: "hold:board" }, { name: "bug" }] } }),
    removed(11, { reason: "failed_checks", beforeCommit: null }, "PullRequestCommit"),
    removed(12, { reason: "manual", actor: { login: "a-person" } }, "RemovedFromMergeQueueEvent"),
    removed(13, { reason: "merged" }, "RemovedFromMergeQueueEvent"),
    approved(14, { reviewDecision: null }),
  ];
  const { text } = await checkIn(answered({ r0: listOf(rows), r1: listOf([]), r2: listOf([]) }));
  assert.deepEqual(text.split("\n").filter((line) => line.startsWith("- hey-proxie")), [
    "- hey-proxie/atomaut#10 \"pull 10\" by someone: never in the merge queue; draft; held (hold:board)",
    "- hey-proxie/atomaut#11 \"pull 11\" by someone: taken out of the merge queue 05:00Z: failed_checks (failed jobs not read); the head moved since",
    "- hey-proxie/atomaut#12 \"pull 12\" by someone: taken out of the merge queue 05:00Z: manual, by a-person",
    "- hey-proxie/atomaut#13 \"pull 13\" by someone: never in the merge queue",
    "- hey-proxie/atomaut#14 \"pull 14\" by someone: never in the merge queue",
  ]);
});

test("HEY-396: one gh call reads three repositories and 250 pull requests", async () => {
  const { text, calls } = await checkIn(answered({ r0: many(100, 100), r1: many(200, 100), r2: many(300, 50) }));
  assert.match(text, /Approved, but neither armed nor queued \(250\):/);
  assert.equal(calls.length, 1);
});

test("HEY-396: a repository read only in part says so", async () => {
  const { text } = await checkIn(answered({ r0: listOf([], { hasNextPage: true }), r1: listOf([]), r2: listOf([]) }));
  assert.match(text, /^hey-proxie\/atomaut: only its newest 100 were read$/m);
});

test("HEY-396: a list read whole with nothing in it adds no line", async () => {
  const { text } = await checkIn(answered({ r0: listOf([]), r1: listOf([]), r2: listOf([]) }));
  assert.doesNotMatch(text, /Approved/);
});

test("HEY-396: a call GitHub refuses, an answer that cannot be parsed, an empty repository list and an older board each say the list was not read, never none", async () => {
  const unreadable = [
    await checkIn(answered({}, { status: 1, stdout: "", stderr: "gh: HTTP 502" })),
    await checkIn(answered({}, { stdout: "<html>" })),
    await checkIn(ALL_READ, { repositories: [] }),
    await checkIn(ALL_READ, { older: true }),
  ];
  for (const { text } of unreadable) {
    assert.match(text, /^Approved but not queued: not read \(.+\)$/m);
    assert.doesNotMatch(text, /neither armed nor queued/);
  }
});

test("HEY-396: a repository GitHub cannot resolve is named as not read beside the others' list, although gh exits 1", async () => {
  const partial = answered({ r0: listOf([EJECTED]), r1: null, r2: listOf([]) }, { status: 1, stderr: "gh: Could not resolve to a Repository" });
  const { text } = await checkIn(partial);
  assert.match(text, /neither armed nor queued \(1\):\n- hey-proxie\/atomaut#2777 /);
  assert.match(text, /^Approved but not queued: not read: hey-proxie\/plugin$/m);
});

test("HEY-396: detail: true carries the list under unqueued, and null when it is unread", async () => {
  const detailed = await checkIn(ALL_READ, { args: { detail: true } });
  const read = JSON.parse(detailed.text) as UnqueuedReading;
  assert.deepEqual(read.unqueued[0].pulls[0].removal.failedJobs, ["lint"]);
  const unreadDetailed = await checkIn(ALL_READ, { args: { detail: true }, older: true });
  const unread = JSON.parse(unreadDetailed.text) as OlderBoardReading;
  assert.equal(unread.unqueued, null);
});

test("HEY-396 (a): check_in names #2777 whose head has no check run at all once it is over 5 minutes old, armed or not, with what starts the checks", async () => {
  const at = Date.parse("2026-12-25T06:40:00Z");
  const since = "no check run on the head since 06:24Z: `gh pr update-branch 2777 -R hey-proxie/atomaut`, or a new commit, starts the checks";
  const unarmed = await checkIn(answered({ r0: listOf([UNCHECKED]), r1: listOf([]), r2: listOf([]) }), { at });
  assert.ok(unarmed.text.includes(`failed_checks (lint); ${since}`), unarmed.text);
  const armed = await checkIn(answered({ r0: listOf([{ ...UNCHECKED, autoMergeRequest: { enabledAt: "2026-12-25T06:32:28Z" } }]), r1: listOf([]), r2: listOf([]) }), { at });
  assert.match(armed.text, /^Approved and armed, but the head has no check run \(1\):$/m);
  assert.ok(armed.text.includes(since), armed.text);
  const young = await checkIn(answered({ r0: listOf([{ ...UNCHECKED, autoMergeRequest: { enabledAt: "2026-12-25T06:32:28Z" } }]), r1: listOf([]), r2: listOf([]) }), { at: Date.parse("2026-12-25T06:29:00Z") });
  assert.doesNotMatch(young.text, /no check run|#2777/);
});

test("HEY-545: check_in says GitHub could not start the job, in place of failed_checks, for the removal the board judged at that head", async () => {
  const removedAt = "2026-12-25T05:00:00Z";
  const run = "https://github.com/hey-proxie/atomaut/actions/runs/52299569802";
  const listed = answered({ r0: listOf([approved(11, { removals: { nodes: [{ createdAt: removedAt, actor: { login: "github-merge-queue" }, reason: "failed_checks", beforeCommit: null }] }, since: { nodes: [{ __typename: "RemovedFromMergeQueueEvent" }] } })]), r1: listOf([]), r2: listOf([]) });
  const lineWith = async (over: Partial<QueueReturn>) => {
    const stateDirectory = temporaryDirectory("unqueued-unstarted-");
    const entry: QueueReturn = { head: HEAD, at: Date.parse(removedAt), unstarted: { jobs: ["suite (3)"], cause: "no action", runUrl: run }, ...over };
    await changeQueueReturn(stateDirectory, "https://github.com/hey-proxie/atomaut/pull/11", { change: () => entry, now: entry.at });
    const { text } = await checkIn(listed, { stateDirectory });
    return present(text.split("\n").find((line) => line.startsWith("- hey-proxie")), "the check-in line for hey-proxie").replace(/^.*? by someone: /, "");
  };
  const words = `taken out of the merge queue 05:00Z: GitHub could not start suite (3): no action (${run})`;
  assert.equal(await lineWith({ returned: { at: Date.parse("2026-12-25T05:02:00Z"), after: Date.parse(removedAt) } }), `${words}; put back once at this head at 05:02Z`);
  assert.equal(await lineWith({ returned: { at: 1, after: 1 } }), `${words}; already put back once at this head, so it is left to you`);
  const today = "taken out of the merge queue 05:00Z: failed_checks (failed jobs not read)";
  assert.equal(await lineWith({ head: "b".repeat(40) }), today, "judged at another head");
  assert.equal(await lineWith({ at: 1 }), today, "judged for another removal");
  assert.equal(await lineWith({ unstarted: undefined, real: true }), today);
});
