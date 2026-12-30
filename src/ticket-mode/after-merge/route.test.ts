import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { ticketOf } from "../pull-reading/kept-pulls-fixture.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { createBoard, type QueueEntryView, type QueueView } from "../server.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { emptyChecks } from "./checks.ts";
import { seedChecks } from "./checks/seeding.ts";
import type { ErrorBody, FollowUpAnswer, PostponedView } from "./route.test.types.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "./store.ts";

const LINE = "Chairman session: the next major arrives as a ticket.";
const PERSON_LINE = "The chairman chooses the licence.";
const DAY = 24 * 60 * 60 * 1000;
const noop = () => {};

/** The body the board `made` answers for a GET of `path`. */
const getOf = async (made: Pick<ReturnType<typeof board>, "api">, path: string) => {
  const [, body] = await made.api("GET", path, { body: {} });
  return body;
};

/** The status the board `made` answers for a GET of `path`. */
const statusOf = async (made: Pick<ReturnType<typeof board>, "api">, path: string) => {
  const [status] = await made.api("GET", path, { body: {} });
  return status;
};

async function assertVerifierClosesCheck(result: "passed" | "superseded") {
  const made = board();
  const [status, answer] = await made.api("POST", "/api/after-merge/A11-235/1", { body: { result, evidence: "A11-284 was filed by the dependency sweep", by: "agent" } });
  assert.equal(status, 200, result);
  assert.deepEqual(answer, { check: { ...loadChecks(made.path).checks["A11-235#1"] }, followUpText: null });
  assert.deepEqual([loadChecks(made.path).checks["A11-235#1"].state, loadChecks(made.path).checks["A11-235#1"].closedBy], [result, "agent"]);
  assert.equal(loadChecks(made.path).checks["A11-235#1"].closedAt, 9000);
  assert.deepEqual(await made.listed(), [["A11-233#1", "open"]], `a ${result} check was never in the person's list`);
}

/**
 * A board over a stub pool whose state directory holds A11-235's open check, an agent's (from a line no plan names a runner for), and A11-233's, which waits on the person for an item of the escalation list; a ticket with a run on
 * the queue shows its checks on its Run detail.
 * @param now the time the board reads as now, in milliseconds
 */
function board(now = 9000) {
  const directory = temporaryDirectory("after-merge-route-");
  const settings = parseTicketSettings({ clones: { "agent-org": "/r/agent-org" }, stateDir: directory });
  const pool = { tick: async () => {}, stop: noop, close: async () => {}, dismiss: async () => {}, remove: async () => {}, respond: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: noop,
    releaseReviewers: noop, retargetStacked: noop, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: noop, stopWriterRun: noop, reviewNewHeads: noop };
  const made = createBoard({ settings, source: createFakeTracker(), codeHost: createFakeCodeHost(), key: "k".repeat(48), queuePath: join(directory, "tickets", "queue.json"), choicePath: join(directory, "choice.json"),
    pool, now: () => now, next: () => null });
  const path = afterMergeChecksPath(directory);
  const seeded = seedChecks(emptyChecks(), [{ ticket: { key: "A11-235", url: "https://linear.app/a11ign/issue/A11-235" }, finishedAt: 1000, afterMerge: [{ line: LINE, owner: null }] },
    { ticket: { key: "A11-233", url: "https://linear.app/a11ign/issue/A11-233" }, finishedAt: 2000, afterMerge: [{ line: PERSON_LINE, owner: "The chairman" }] }], { now: 1000 });
  saveChecks(path, { checks: { ...seeded.checks, "A11-233#1": { ...seeded.checks["A11-233#1"], runner: "person", escalation: "legal" } } });
  const listed = async () => ((await getOf(made, "/api/queue")) as QueueView).afterMergeChecks?.map(({ id, state }) => [id, state]);
  return { ...made, path, listed };
}

test("A11-302: GET /api/queue lists only the checks that wait on the person, each with its owner, and not the org's", async () => {
  const { api } = board();
  const [status, view] = await api("GET", "/api/queue", { body: {} });
  assert.equal(status, 200);
  assert.deepEqual((view as QueueView).afterMergeChecks, [{
    id: "A11-233#1", key: "A11-233", url: "https://linear.app/a11ign/issue/A11-233", line: PERSON_LINE, runner: "person", listedAt: 2000, state: "open", owner: "The chairman", followUpText: null, needsYou: "legal or licensing", overdue: false, parkable: true,
  }], "A11-235's agent check is not the person's, though it is open");
});

test("A11-302: the queue carries a count of the org's open checks older than three days, and the person's checks are not in it", async () => {
  const young = board(2000 + 2 * DAY);
  assert.deepEqual(((await getOf(young, "/api/queue")) as QueueView).afterMergeOrg, { open: 1, stale: 0 });
  const old = board(1000 + 3 * DAY + 1);
  assert.deepEqual(((await getOf(old, "/api/queue")) as QueueView).afterMergeOrg, { open: 1, stale: 1 }, "A11-235 listed at 1000 is just over three days old; A11-233 waits on the person and is not counted");
  const closed = board(1000 + 9 * DAY);
  await closed.api("POST", "/api/after-merge/A11-235/1", { body: { result: "passed", evidence: "seen", by: "agent" } });
  assert.deepEqual(((await getOf(closed, "/api/queue")) as QueueView).afterMergeOrg, { open: 0, stale: 0 }, "a closed check is not counted");
});

test("A11-302: a ticket's Run detail lists its checks of every runner, with who closed them", async () => {
  const made = board();
  made.store.set(enqueue(emptyQueue(1), [ticketOf("A11-235")], { choice: { model: "sonnet", effort: "high" }, now: 1 }));
  const before = (await getOf(made, "/api/queue/A11-235")) as QueueEntryView;
  assert.deepEqual(before.afterMergeChecks?.map(({ id, runner, state, watching }) => [id, runner, state, watching]), [["A11-235#1", "agent", "open", null]]);
  await made.api("POST", "/api/after-merge/A11-235/1", { body: { result: "failed", evidence: "no ticket arrived", by: "agent" } });
  const after = (await getOf(made, "/api/queue/A11-235")) as QueueEntryView;
  assert.deepEqual(after.afterMergeChecks?.map(({ id, state, result, closedBy }) => [id, state, result, closedBy]), [["A11-235#1", "failed", "no ticket arrived", "agent"]]);
  assert.deepEqual(((await getOf(made, "/api/queue/A11-233")) as ErrorBody).error, "no run A11-233 on the queue", "a ticket with no run has no Run detail");
});

test("A11-302: a verifier run closes its check through the route, and the row it never had does not appear in the person's list", async () => {
  for (const result of ["passed", "superseded"] as const) {
    await assertVerifierClosesCheck(result);
  }
});

test("A11-302: the person's session is no closer of a check: a close by it is refused, and so is a close by the board", async () => {
  const made = board();
  await assert.rejects(made.api("POST", "/api/after-merge/A11-235/1", { body: { result: "passed", evidence: "x", by: "session" } }), /by must be agent or person: the person's session runs no check, and the board closes its own/);
  await assert.rejects(made.api("POST", "/api/after-merge/A11-235/1", { body: { result: "passed", evidence: "x", by: "board" } }), /by must be agent or person/);
  assert.equal(loadChecks(made.path).checks["A11-235#1"].state, "open");
});

test("A11-277: a failed close by a person answers with the pre-filled follow-up, stays listed until the follow-up is decided, and a second close is refused", async () => {
  const made = board();
  const [status, answer] = await made.api("POST", "/api/after-merge/A11-233/1", { body: { result: "failed", evidence: "no ticket arrived for @x/y@2", by: "person" } });
  assert.equal(status, 200);
  assert.match((answer as FollowUpAnswer).followUpText, /^Follow-up to A11-233: its after-merge check failed\.\n\nThe check: .*\nWhat was seen: no ticket arrived for @x\/y@2\n\nRelated: A11-233\.$/);
  assert.deepEqual(await made.listed(), [["A11-233#1", "failed"]]);
  assert.deepEqual(await made.api("POST", "/api/after-merge/A11-233/1", { body: { result: "passed", evidence: "ok", by: "person" } }),
    [409, { error: "A11-233#1 is already failed, closed by a person: no ticket arrived for @x/y@2" }]);
  const [decided] = await made.api("POST", "/api/after-merge/A11-233/1/follow-up", { body: { writer: "w-3" } });
  assert.equal(decided, 200);
  assert.equal(loadChecks(made.path).checks["A11-233#1"].followUp, "w-3");
  assert.deepEqual(await made.listed(), [], "the follow-up decided, the row leaves");
});

test("A11-277: empty, multi-line and too-long evidence is refused, and the check stays open", async () => {
  const made = board();
  const close = (evidence: unknown) => made.api("POST", "/api/after-merge/A11-233/1", { body: { result: "passed", evidence, by: "person" } as never });
  assert.deepEqual(await close(""), [400, { error: "evidence must say, in one line, what was seen" }]);
  assert.deepEqual(await close("seen\non the board"), [400, { error: "evidence must be one line" }]);
  assert.deepEqual(await close("x".repeat(301)), [400, { error: "evidence must be at most 300 characters" }]);
  await assert.rejects(close(undefined), /evidence must be one line saying what was seen/, "a body with no evidence THROWS, which the handler answers with 400");
  await assert.rejects(made.api("POST", "/api/after-merge/A11-233/1", { body: { result: "maybe", evidence: "x", by: "person" } }), /result must be passed, failed, superseded or later/);
  assert.deepEqual(await made.listed(), [["A11-233#1", "open"]]);
  assert.deepEqual(await made.api("POST", "/api/after-merge/A11-233/2", { body: { result: "passed", evidence: "x", by: "person" } }), [404, { error: "no After-merge check A11-233#2" }]);
});

test("A11-302: GET /api/after-merge/audit says whether any open check is still on the retired runner or is an org check past three days outside its window", async () => {
  const fresh = board(1000 + DAY);
  assert.deepEqual(await fresh.api("GET", "/api/after-merge/audit", { body: {} }), [200, { ok: true, unmigrated: [], stale: [] }]);
  const old = board(1000 + 4 * DAY);
  assert.deepEqual(await old.api("GET", "/api/after-merge/audit", { body: {} }), [200, { ok: false, unmigrated: [], stale: ["A11-235#1"] }], "A11-235's agent check is four days old; A11-233 waits on the person");
  const retired = board();
  saveChecks(retired.path, { checks: { ...loadChecks(retired.path).checks, "A11-235#1": { ...loadChecks(retired.path).checks["A11-235#1"], runner: "session" } } });
  assert.deepEqual((await getOf(retired, "/api/after-merge/audit")), { ok: false, unmigrated: ["A11-235#1"], stale: [] });
});

test("A11-302: a checks file that cannot be read is said by the queue, the Run detail and the audit, never shown as an empty list, a zero count or a ticket with no checks", async () => {
  const made = board();
  made.store.set(enqueue(emptyQueue(1), [ticketOf("A11-235")], { choice: { model: "sonnet", effort: "high" }, now: 1 }));
  writeFileSync(made.path, "{ not json");
  const queue = (await getOf(made, "/api/queue")) as QueueView;
  assert.match(queue.afterMergeUnreadable ?? "", /^the After-merge checks cannot be read, so none is listed: /);
  assert.deepEqual([queue.afterMergeChecks, queue.afterMergeOrg], [undefined, undefined], "no list and no count are made up");
  const detail = (await getOf(made, "/api/queue/A11-235")) as QueueEntryView;
  assert.match(detail.afterMergeUnreadable ?? "", /cannot be read/);
  assert.equal(detail.afterMergeChecks, undefined);
  await assert.rejects(made.api("GET", "/api/after-merge/audit", { body: {} }), SyntaxError, "the audit throws, which the handler answers with 400: it never reports ok on a file it could not read");
  assert.equal((await statusOf(made, "/api/queue")), 200, "the rest of the queue is still answered");
  writeFileSync(made.path, "{ not json");
  assert.equal(readFileSync(made.path, "utf8"), "{ not json", "and the file is not written over");
});

/** A stub board whose A11-235 check is postponed until a day. */
function postponedBoard() {
  const made = board();
  const file = loadChecks(made.path);
  saveChecks(made.path, { checks: { ...file.checks, "A11-235#1": { ...file.checks["A11-235#1"], dueAt: DAY, readAgain: { times: 1, why: "young" } } } });
  const post = (body: Record<string, unknown>) => made.api("POST", "/api/after-merge/A11-235/1/check-now", { body });
  const postponed = async () => {
    const view = (await getOf(made, "/api/queue")) as PostponedView;
    return view.afterMergePostponed;
  };
  return { ...made, post, postponed };
}

test("HEY-469: check-now makes a postponed check due, and the queue view no longer lists it", async () => {
  const made = postponedBoard();
  assert.deepEqual(await made.postponed(), [{ id: "A11-235#1", dueAt: DAY, times: 1, why: "young" }]);
  const [status] = await made.post({ confirm: true, who: "Dana" });
  assert.equal(status, 200);
  const check = loadChecks(made.path).checks["A11-235#1"];
  assert.deepEqual([check.dueAt, check.calledNow, check.state], [9000, { at: 9000, who: "Dana" }, "open"]);
  assert.deepEqual(await made.postponed(), []);
});

test("HEY-469: check-now without confirm or with a bad name is refused and changes nothing", async () => {
  const made = postponedBoard();
  const before = readFileSync(made.path, "utf8");
  for (const body of [{}, { confirm: "true" }, { confirm: true, who: 1 }, { confirm: true, who: "a\nb" }]) {
    const [status] = await made.post(body);
    assert.equal(status, 400, JSON.stringify(body));
  }
  assert.equal(readFileSync(made.path, "utf8"), before);
});

test("HEY-469: the queue view lists only open agent checks a read-again still holds, soonest first, each with what it waits for", async () => {
  const made = board();
  const base = loadChecks(made.path).checks["A11-235#1"];
  const held = { ...base, dueAt: DAY, readAgain: { times: 1, why: "young" } };
  const waitsFor = { pullRequest: "https://github.com/a11ign/control/pull/9", until: "merged" } as const;
  const checks = [
    { ...held, id: "A11-235#1", dueAt: 2 * DAY },
    { ...held, id: "A11-235#2", waitsFor },
    { ...held, id: "A11-235#3", state: "passed" as const },
    { ...held, id: "A11-235#4", runner: "board" as const },
    { ...held, id: "A11-235#5", readAgain: undefined },
    { ...held, id: "A11-235#6", dueAt: 9000 },
  ];
  saveChecks(made.path, { checks: Object.fromEntries(checks.map((one) => [one.id, one])) });
  const view = (await getOf(made, "/api/queue")) as PostponedView;
  assert.deepEqual(view.afterMergePostponed, [{ id: "A11-235#2", dueAt: DAY, times: 1, why: "young", waitsFor }, { id: "A11-235#1", dueAt: 2 * DAY, times: 1, why: "young" }]);
});

test("HEY-491: a person's close of an agent's check is refused and leaves the file as it was; a verifier run's close still works", async () => {
  const made = board();
  const before = readFileSync(made.path, "utf8");
  const refused = await made.api("POST", "/api/after-merge/A11-235/1", { body: { result: "passed", evidence: "seen", by: "person" } });
  assert.deepEqual(refused, [409, { error: "A11-235#1 is an agent's check, which a verifier run closes" }]);
  assert.equal(readFileSync(made.path, "utf8"), before);
  const [status] = await made.api("POST", "/api/after-merge/A11-235/1", { body: { result: "passed", evidence: "seen", by: "agent" } });
  assert.equal(status, 200);
});
