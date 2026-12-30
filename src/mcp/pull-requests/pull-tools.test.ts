import assert from "node:assert/strict";
import { readdirSync,readFileSync } from "node:fs";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { mcpRoutes } from "../../ticket-mode/board-routes/mcp-routes.ts";
import { boardClientOf, CALL_MS } from "../board/board-client.ts";
import { fakeBoard, serveFakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes } from "../board/fake-board.test.support.types.ts";
import { CONCISE_BYTES, DETAIL_BYTES } from "../cap.ts";
import { boardTools } from "../server.ts";
import type { SchemaWithRequired } from "../tool-arguments.types.ts";
import { pullTools, REVIEW_CALL_MS } from "./pull-tools.ts";
import type { CloseWorld, DetailRecord, EditedFlag, FailuresDetail, PullCallResult, PullDetailAnswer } from "./pull-tools.types.ts";

const KEY = "k".repeat(48);
const NOW = new Date(2026, 11, 4, 12).getTime();
const URL = "https://github.com/a11ign/lab/pull/7";
const HEAD = "2".repeat(40);

const RECORD: PullRecord = {
  url: URL, repository: "a11ign/lab", number: 7, title: "feat: scratch", body: "What it does.\n\nWhy it does it.", author: "a-person", state: "open", draft: true, base: "main", branch: "scratch/x", head: HEAD,
  merge: { mergeable: "conflicting", mergeState: "DIRTY", reviewDecision: "changes-requested", armed: false, queued: false, queuePosition: null },
  reviews: [{ author: "reviewer", state: "APPROVED", at: "2026-12-04T09:00:00Z", commit: "1".repeat(40), body: "ok", url: `${URL}#r1` }, { author: "reviewer", state: "CHANGES_REQUESTED", at: "2026-12-04T10:00:00Z", commit: HEAD, body: "no", url: `${URL}#r2` }],
  inlineComments: [{ author: "reviewer", path: "src/a.ts", line: 3, at: "2026-12-04T10:00:00Z", body: "why?", url: `${URL}#c1`, resolved: false }, { author: "reviewer", path: "src/a.ts", line: 4, at: "2026-12-04T10:01:00Z", body: "nit", url: `${URL}#c2`, resolved: true }],
  checks: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE", required: true, detailsUrl: null }, { name: "lint", status: "COMPLETED", conclusion: "SUCCESS", required: false, detailsUrl: null }, { name: "e2e", status: "IN_PROGRESS", conclusion: null, required: false, detailsUrl: null }],
  files: ["src/a.ts", "scratch/a11-477.md"], filesComplete: true,
  overlapping: [{ url: "https://github.com/a11ign/lab/pull/9", number: 9, title: "feat: the successor", branch: "b9", sharedFiles: ["src/a.ts", "scratch/a11-477.md"] }], overlapComplete: true,
};

const ROUTES: Routes = {
  "GET /api/pulls/record?pull=lab%237&queue=1": RECORD,
  "POST /api/pulls/close": (body) => [200, { url: URL, key: body.key, heading: "## Decisions (the chairman, 2026-12-04)", branch: "scratch/x", commits: 1, files: 1, filesComplete: true }],
};

const queueLineOf = async (record: Readonly<Record<string, unknown>>) => {
  const { text } = await call("pr", { pull: "lab#7" }, { "GET /api/pulls/record?pull=lab%237&queue=1": record });
  return text.split("\n").filter((line) => line.startsWith("merge queue:"));
};

/**
 * The tool `name` over a fake board, called with `commandArguments`: its answer and the calls it sent.
 * @param name the tool's name
 * @param commandArguments the arguments the tool is called with
 * @param routes what the fake board answers
 */
async function call(name: string, commandArguments: Record<string, unknown>, routes: Routes = ROUTES): Promise<PullCallResult> {
  const board = fakeBoard(routes);
  const tool = pullTools({ board }).find((each) => each.name === name);
  assert.ok(tool, name);
  return { ...(await tool.call(commandArguments)), calls: board.calls };
}

test("A11-477: pr reads the record from the board's route and answers the head, merge state, checks, reviews, comments, files, overlap and body in a few lines", async () => {
  const answer = await call("pr", { pull: "lab#7" });
  assert.deepEqual(answer.calls, [{ method: "GET", path: "/api/pulls/record?pull=lab%237&queue=1" }]);
  assert.equal(answer.text, [
    `a11ign/lab#7 "feat: scratch" by a-person, open, draft: main ← scratch/x at 2222222`,
    "merge: conflicting, DIRTY, review changes-requested, not armed, not queued",
    "checks: 1 green, 1 red (gate), 1 pending; required red: gate",
    "reviews: reviewer CHANGES_REQUESTED",
    "2 inline comments (1 unresolved)",
    "2 files changed",
    "overlaps a11ign/lab#9 \"feat: the successor\" on src/a.ts, +1",
    "body:", "What it does.", "Why it does it.",
  ].join("\n"));
});

test("A11-477: pr's concise answer stays under 2 KB for a record with 300 files and 100 comments, and detail: true is valid JSON within 200 KB", async () => {
  const big: PullRecord = { ...RECORD, body: "line\n".repeat(500), files: Array.from({ length: 300 }, (_, at) => `src/file-${at}.ts`),
    inlineComments: Array.from({ length: 100 }, (_, at) => ({ ...RECORD.inlineComments[0], body: "x".repeat(3000), url: `${URL}#c${at}` })),
    overlapping: Array.from({ length: 10 }, (_, at) => ({ ...RECORD.overlapping[0], number: 20 + at })) };
  const routes: Routes = { "GET /api/pulls/record?pull=lab%237&queue=1": big };
  const concise = await call("pr", { pull: "lab#7" }, routes);
  assert.ok(Buffer.byteLength(concise.text) <= CONCISE_BYTES, `${Buffer.byteLength(concise.text)} bytes`);
  assert.match(concise.text, /^100 inline comments \(100 unresolved\)$/m);
  assert.match(concise.text, /and \d+ more: call again with detail: true for all of them$/);
  const detail = await call("pr", { pull: "lab#7", detail: true }, routes);
  assert.ok(Buffer.byteLength(detail.text) <= DETAIL_BYTES, `${Buffer.byteLength(detail.text)} bytes`);
  const parsed = JSON.parse(detail.text) as DetailRecord;
  assert.equal(parsed.url, URL);
  assert.ok((parsed.omitted?.inlineComments?.dropped ?? 0) > 0, "the oldest inline comments are dropped first, and the answer says how many");
  assert.deepEqual(parsed.files.length, 300, "the files are kept while the comments alone bring it under the cap");
});

test("pr with failures: true asks the board for them and adds each red check's excerpt or why there is none; longer with detail: true", async () => {
  const failures = [{ name: "gate", conclusion: "FAILURE", excerpt: "failing tests (1):\n- a.test.ts :: adds" }, { name: "scan", conclusion: "CANCELLED", excerpt: null, note: "cancelled" }];
  const routes: Routes = { "GET /api/pulls/record?pull=lab%237&queue=1&failures=1": { ...RECORD, failures }, "GET /api/pulls/record?pull=lab%237&queue=1&failures=all": { ...RECORD, failures } };
  const answer = await call("pr", { pull: "lab#7", failures: true }, routes);
  assert.equal(answer.isError, undefined, answer.text);
  assert.match(answer.text, /why the red checks failed, at 2222222:\n== gate \(FAILURE\)\nfailing tests \(1\):\n- a\.test\.ts :: adds\n== scan \(CANCELLED\)\ncancelled$/);
  const detail = await call("pr", { pull: "lab#7", failures: true, detail: true }, routes);
  assert.deepEqual((JSON.parse(detail.text) as FailuresDetail).failures, failures);
});

test("pr with failures: true says when no check is red, and when the board is too old to say, and refuses failures that is no boolean", async () => {
  const path = "GET /api/pulls/record?pull=lab%237&queue=1&failures=1";
  const greenChecks = await call("pr", { pull: "lab#7", failures: true }, { [path]: { ...RECORD, failures: [] } });
  assert.match(greenChecks.text, /no check is red$/);
  const redChecks = await call("pr", { pull: "lab#7", failures: true }, { [path]: RECORD });
  assert.match(redChecks.text, /restart_board$/);
  const refused = await call("pr", { pull: "lab#7", failures: "yes" });
  assert.deepEqual([refused.text, refused.isError, refused.calls], ["failures must be true or false", true, []]);
});

test("A11-477: close_pr sends the close with confirm and answers one line naming the carry-over and the branch left in place", async () => {
  const answer = await call("close_pr", { pull: "lab#7", key: "A11-1", successor: "lab#9", who: "the chairman", confirm: true });
  assert.deepEqual(answer.calls, [{ method: "POST", path: "/api/pulls/close", body: { pull: "lab#7", key: "A11-1", successor: "lab#9", who: "the chairman", confirm: true } }]);
  assert.deepEqual({ text: answer.text, isError: answer.isError },
    { text: `closed ${URL}; carry-over (1 commits, 1 files) recorded in A11-1's Decisions under "## Decisions (the chairman, 2026-12-04)"; branch scratch/x left in place`, isError: undefined });
});

testEach("close_pr refuses without confirm: true, or with a malformed argument, sending nothing", [
  { name: "no confirm", args: { pull: "lab#7", key: "A11-1" }, said: /^refused: closing lab#7 needs confirm: true, so it is never done by a default or a guess$/ },
  { name: "confirm false", args: { pull: "lab#7", key: "A11-1", confirm: false }, said: /^refused: closing lab#7 needs confirm: true/ },
  { name: "no key", args: { pull: "lab#7", confirm: true }, said: /^key must be a ticket's key/ },
  { name: "no pull", args: { key: "A11-1", confirm: true }, said: /^pull must be a non-empty string$/ },
], async ({ args: commandArguments, said }) => {
  const answer = await call("close_pr", commandArguments);
  assert.equal(answer.isError, true);
  assert.match(answer.text, said);
  assert.deepEqual(answer.calls, []);
});

test("A11-477: the board's refusal is answered unchanged", async () => {
  const refusal = "A11-1's Decisions record no decision to close a11ign/lab#7: record one first, for example with add_decision \"Close a11ign/lab#7: superseded by …\", then call close_pr again";
  const answer = await call("close_pr", { pull: "lab#7", key: "A11-1", confirm: true }, { "POST /api/pulls/close": () => [409, { error: refusal }] });
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text: refusal, isError: true });
});

test("A11-477: pr is a read-only open-world tool, and close_pr is destructive, open-world, and requires confirm", () => {
  const tools = pullTools({ board: fakeBoard({}) });
  assert.deepEqual(tools.map(({ name, annotations }) => [name, annotations?.readOnlyHint, annotations?.destructiveHint, annotations?.openWorldHint]), [["pr", true, undefined, true], ["review", false, true, true], ["close_pr", false, true, true]]);
  assert.deepEqual(tools.slice(1).map(({ inputSchema }) => (inputSchema as SchemaWithRequired).required), [["pull", "confirm"], ["pull", "key", "confirm"]]);
});

test("A11-477 done-when, before merge: close_pr goes MCP to HTTP to the board's route to the fake GitHub and the fake tracker: the carry-over is written, the pull request closed, the branch left", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-9", { description: "Scratch.\n\n## Decisions (the chairman, 2026-12-04)\n\n* **Decision:** Close a11ign/lab#7: A11-477 close_pr check\n" })]);
  const host = hostWithScratchPull();
  const dependencies = { source: tracker, now: () => NOW, codeHost: host, repositories: async () => ["a11ign/lab"] };
  const route = async (method: string, path: string, body: Record<string, unknown>) => {
    const [bare, query = ""] = path.split("?", 2);
    return (await mcpRoutes(dependencies, { method, path: bare, body, query: new URLSearchParams(query) })) ?? [404, { error: "no route" }] as const;
  };
  await using served = await serveFakeBoard({
    "GET /api/pulls/record?pull=lab%237&queue=1": () => route("GET", "/api/pulls/record?pull=lab%237&queue=1", {}),
    "POST /api/pulls/close": (body) => route("POST", "/api/pulls/close", body),
  }, KEY);
  await assertReadThenClosed(served.port, { tracker, host });
});

/** The modules of `folder`, where a route's parts are, each by its path from here. */
const partsOf = (folder: string): string[] => readdirSync(new globalThis.URL(folder, import.meta.url)).filter((name) => !name.endsWith(".test.ts")).map((name) => `${folder}${name}`);

test("A11-477: the only way to GitHub is the board's code host: the MCP server and the pull route run no program and import no GitHub plugin", () => {
  const files = ["./pull-tools.ts", "../server.ts", "../board/board-client.ts", "../../ticket-mode/pull-routes/pull-route.ts", "../../ticket-mode/pull-routes/pull-close-decision.ts", ...partsOf("../../ticket-mode/pull-routes/pull-route/")];
  assert.ok(files.includes("../../ticket-mode/pull-routes/pull-route/close.ts"), "the route's parts are read too");
  for (const file of files) {
    const source = readFileSync(new globalThis.URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /from "node:child_process"|plugins\/github|\bgh\(/, `${file} reaches GitHub only through the board's code host`);
  }
});

/** `pr` then `close_pr` through the board on `port`: the carry-over is written to `tracker`, and `host`'s pull request is closed with its branch left. */
async function assertReadThenClosed(port: number, { tracker, host }: CloseWorld): Promise<void> {
  const tools = boardTools(boardClientOf(port, KEY));
  const read = await present(tools.find(({ name }) => name === "pr"), "the pr read tool").call({ pull: "lab#7" });
  assert.match(read.text, /^a11ign\/lab#7 "Pull request 7" by fake-author, open: main ← scratch\/a11-477-close-check at 2222222\n.*\n.*\nreview gate: required checks settled green\n.*\n.*\n1 files changed/);
  const closed = await present(tools.find(({ name }) => name === "close_pr"), "the close_pr tool").call({ pull: "lab#7", key: "A11-9", confirm: true });
  assert.deepEqual(closed, { text: `closed ${URL}; carry-over (1 commits, 1 files) recorded in A11-9's Decisions under "## Decisions (Fake Person, 2026-12-04)"; branch scratch/a11-477-close-check left in place` });
  const carried = await tracker.read("A11-9");
  assert.match(carried?.description ?? "", /\* \*\*Decision:\*\* Closing https:\/\/github\.com\/a11ign\/lab\/pull\/7 unmerged\. Carry-over, the work only its branch `scratch\/a11-477-close-check` has over `main` at 2222222: 1 commits \(2222222 chore: scratch\) changing 1 files \(scratch\/a11-477\.md\)\./);
  assert.equal(host.pullAt(URL)?.state, "closed");
  assert.match(host.closes.closed.at(0)?.comment ?? "", /^Closed unmerged by atomaut, as decided in A11-9: "Close a11ign\/lab#7: A11-477 close_pr check"\. .* The branch `scratch\/a11-477-close-check` is left in place\.$/);
  assert.ok(host.calls.every((made) => !/branch|ref/i.test(made)), "no call of the code host touches a branch");
}

/** A fake code host with `a11ign/lab#7` open, its branch holding one commit of one scratch file. */
function hostWithScratchPull(): ReturnType<typeof createFakeCodeHost> {
  const host = createFakeCodeHost();
  host.seedPull("a11ign/lab", 7, { head: HEAD, files: ["scratch/a11-477.md"], closedWork: { branch: "scratch/a11-477-close-check", commits: [{ sha: HEAD, subject: "chore: scratch" }], files: ["scratch/a11-477.md"] } });
  return host;
}

/** What the board answers to a review start, when a test gives no routes of its own. */
const REVIEW_ROUTES: Routes = { "POST /api/pulls/review": { said: "started reviewer-7" } };

/**
 * The `review` tool over a fake board, called once: its answer, what it sent, and how long it said to wait.
 *
 * @param commandArguments the call's arguments
 * @param routes what the fake board answers
 */
async function reviewCall(commandArguments: Record<string, unknown>, routes: Routes = REVIEW_ROUTES) {
  const board = fakeBoard(routes);
  const waits: (number | undefined)[] = [];
  const tool = pullTools({ board: { read: board.read, send: (path, body, options) => { waits.push(options?.timeoutMs); return board.send(path, body); } } }).find(({ name }) => name === "review");
  assert.ok(tool);
  return { ...(await tool.call(commandArguments)), calls: board.calls, waits };
}

testEach("HEY-5: review without confirm: true sends the board nothing", [{ name: "none", confirm: undefined }, { name: "false", confirm: false }, { name: "a string", confirm: "true" }], async ({ confirm }) => {
  const answer = await reviewCall({ pull: "lab#7", restart: true, ...(confirm !== undefined && { confirm }) });
  assert.equal(answer.isError, true);
  assert.deepEqual(answer.calls, []);
});

test("HEY-5: review posts the pull request, restart and confirm, answers the board's sentence, and waits longer than an ordinary call", async () => {
  const started = await reviewCall({ pull: " lab#7 ", confirm: true });
  assert.deepEqual([started.text, started.isError], ["started reviewer-7", undefined]);
  assert.deepEqual(started.calls, [{ method: "POST", path: "/api/pulls/review", body: { pull: "lab#7", confirm: true } }]);
  const restarted = await reviewCall({ pull: "lab#7", restart: true, confirm: true });
  assert.deepEqual(restarted.calls[0].body, { pull: "lab#7", restart: true, confirm: true });
  assert.deepEqual(restarted.waits, [REVIEW_CALL_MS]);
  assert.ok(REVIEW_CALL_MS > CALL_MS);
});

test("HEY-5: the board's refusal of a review is the tool's answer", async () => {
  const answer = await reviewCall({ pull: "lab#7", confirm: true }, { "POST /api/pulls/review": () => [409, { error: "lab#7 is merged, so nothing reviews it" }] });
  assert.deepEqual([answer.text, answer.isError], ["lab#7 is merged, so nothing reviews it", true]);
});

test("HEY-393: pr prints each paperwork miss straight after the review gate, says when the edit is unread, and adds nothing for no hold", async () => {
  const path = "GET /api/pulls/record?pull=lab%237&queue=1";
  const since = Date.parse("2026-12-04T03:05:00Z");
  const answer = async ({ edited }: EditedFlag) => {
    const read = await call("pr", { pull: "lab#7" }, { [path]: { ...RECORD, reviewGate: "green", paperworkHold: { misses: ["one is missing", "two is missing"], since, edited } } });
    return read.text;
  };
  const unread = await answer({ edited: false });
  assert.ok(unread.includes(`review gate: green\nheld for paperwork since 03:05Z, so no reviewer starts:\n${URL} is missing 2 pieces of paperwork:\n1. one is missing\n2. two is missing\nreviews: `));
  assert.match(await answer({ edited: true }), /2\. two is missing\nthe description was edited since, and the board has yet to read the edit\nreviews: /);
  const plain = await call("pr", { pull: "lab#7" });
  assert.doesNotMatch(plain.text, /paperwork/);
});

test("HEY-394: pr says on a line after the checks what the pull request waits for from GitHub", async () => {
  const waitsForRunner = "waits for a Mac from GitHub, try 3 of 8, next at 05:20Z";
  const { text } = await call("pr", { pull: "lab#7" }, { "GET /api/pulls/record?pull=lab%237&queue=1": { ...RECORD, waitsForRunner } });
  assert.match(text, /\nchecks[^\n]*\nwaits for a Mac from GitHub, try 3 of 8, next at 05:20Z\n/);
});

const EJECTED: PullRecord = { ...RECORD, state: "open", queueRemoval: { at: "2026-12-25T06:12:23Z", reason: "failed_checks", by: null, headMoved: false, groupCommit: "3".repeat(40) } };
const RUN_URL = "https://github.com/a11ign/lab/actions/runs/9";


test("HEY-396: pr says after the merge line when the queue last removed it, why, and what failed in that run", async () => {
  const {text} = await call("pr", { pull: "lab#7" }, { "GET /api/pulls/record?pull=lab%237&queue=1": { ...EJECTED, queueRun: { runUrl: RUN_URL, jobs: ["lint"], builtHead: HEAD } } });
  assert.match(text, /^merge: .*\nmerge queue: last taken out 2026-12-25 06:12Z: failed_checks; failed in the queue run: lint$/m);
});

test("HEY-396: pr's queue line says an unread run, an actor and a moved head, and is not there for a pull request never removed or not open", async () => {
  assert.deepEqual(await queueLineOf({ ...EJECTED, queueRun: null }), ["merge queue: last taken out 2026-12-25 06:12Z: failed_checks; the queue run's failed jobs could not be read"]);
  assert.deepEqual(await queueLineOf({ ...EJECTED, queueRemoval: { ...EJECTED.queueRemoval, reason: "manual", by: "a-person", headMoved: true } }), ["merge queue: last taken out 2026-12-25 06:12Z: manual, by a-person; the head moved since"]);
  assert.deepEqual(await queueLineOf({ ...EJECTED, queueRemoval: null }), []);
  assert.deepEqual(await queueLineOf({ ...EJECTED, state: "merged" }), []);
});

test("HEY-396: pr with failures: true adds why each job of the queue run failed", async () => {
  const queueRun = { runUrl: RUN_URL, jobs: ["lint"], builtHead: HEAD, failures: [{ name: "lint", conclusion: "failed", excerpt: "Missing the separator argument" }] };
  const { text } = await call("pr", { pull: "lab#7", failures: true }, { "GET /api/pulls/record?pull=lab%237&queue=1&failures=1": { ...EJECTED, failures: [], queueRun } });
  assert.match(text, /why the checks are red: no check is red\nwhy the queue run failed:\n== lint \(failed\)\nMissing the separator argument$/);
});

test("HEY-396 (b): pr says the queue run built an older head, so the failure is not the head's", async () => {
  const queueRun = { runUrl: RUN_URL, jobs: ["lint"], builtHead: "9e91300b57611c50b886bb9f0fa1621ddd38ed39" };
  assert.deepEqual(await queueLineOf({ ...EJECTED, head: "57901891bc9ea7f3432cfe17d27a029ce467fa60", queueRun }),
    ["merge queue: last taken out 2026-12-25 06:12Z: failed_checks; failed in the queue run: lint; that run built 9e91300, not the head 5790189, so the failure is not the head's"]);
  const [queueLine] = await queueLineOf({ ...EJECTED, queueRun: { ...queueRun, builtHead: null } });
  assert.match(queueLine, /; which head that run built could not be read$/);
});

test("HEY-396 (a): pr says a head has no check run and what starts the checks", async () => {
  const record = { ...RECORD, head: "57901891bc9ea7f3432cfe17d27a029ce467fa60", uncheckedSince: "2026-12-25T06:24:34Z" };
  const { text } = await call("pr", { pull: "lab#7" }, { "GET /api/pulls/record?pull=lab%237&queue=1": record });
  assert.match(text, /^no check run on the head 5790189 since 06:24Z: `gh pr update-branch 7 -R a11ign\/lab`, or a new commit, starts the checks$/m);
});

test("HEY-396: detail: true cuts the queue run's excerpts before any list the record already had", async () => {
  const failures = Array.from({ length: 8 }, (_, at) => ({ name: `job-${at}`, conclusion: "failed", excerpt: "x".repeat(60_000) }));
  const routes: Routes = { "GET /api/pulls/record?pull=lab%237&queue=1&failures=all": { ...EJECTED, failures: [], queueRun: { runUrl: RUN_URL, jobs: [], builtHead: HEAD, failures } } };
  const { text } = await call("pr", { pull: "lab#7", failures: true, detail: true }, routes);
  const parsed = JSON.parse(text) as PullDetailAnswer;
  assert.deepEqual([parsed.files.length, parsed.checks.length, Object.keys(parsed.omitted)], [EJECTED.files.length, EJECTED.checks.length, ["queueRun.failures"]]);
});
