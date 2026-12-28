import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { enqueue, type Queue, type WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue, saveQueue } from "../queue-store/queue.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { loadAnswers, MAX_RESULT_CHARS, resultOf, sessionAnswersPath } from "./session-answers.ts";
import type { AnswerReply, ErrorBody } from "./session-answers.types.ts";
import { SESSION_ASK_PREFIX } from "./session-ask-words.ts";

const KEY = "a".repeat(48);
const ASK = "On the person's Mac run `atomaut update` and quote its last line; a pass reads 'installed 0.312.0'";
const AT = 5000;
const noop = () => {};
const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/a11ign/issue/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "A11", project: null, priority: 0 }) as Ticket;

async function assertEndedWaitRefused(ended: Partial<WorkingNote>) {
  const { answer, answers } = board(queueWith(["A11-1"], waiting(ended)));
  const [status, body] = await answer("A11-1", { ask: ASK, result: "ok" });
  assert.equal(status, 409, JSON.stringify(ended));
  assert.match((body as ErrorBody).error, /wait on that ask has ended/);
  assert.deepEqual(answers().answers, []);
}

/** A queue holding the runs `keys` name, each with `note` as its working note. */
function queueWith(keys: readonly string[], note: WorkingNote | undefined): Queue {
  const queued = enqueue(emptyQueue(3), keys.map(ticket), { choice: { model: "sonnet", effort: "high" }, now: 0 });
  return { ...queued, entries: queued.entries.map((entry) => ({ ...entry, ...(note !== undefined && { working: note }) })) };
}

const waiting = (over: Partial<WorkingNote> = {}): WorkingNote => ({ reason: "needs the Mac", at: AT, waits: [{ kind: "session", ask: ASK }], ...over });

/**
 * A board over a stub pool whose queue is `queue`, with its state in a directory of its own.
 * @param queue the queue the board starts with
 * @param port the port the board is set to serve on, 4747 when none is given
 */
function board(queue: Queue, port = 4747) {
  const directory = temporaryDirectory("session-answers-");
  const clock = { at: 9000 };
  const settings = parseTicketSettings({ clones: { "agent-org": "/r/agent-org" }, stateDir: directory, tickets: { port } });
  const pool = { tick: async () => {}, stop: noop, close: async () => {}, dismiss: async () => {}, remove: async () => {}, respond: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: noop,
    releaseReviewers: noop, retargetStacked: noop, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: noop, stopWriterRun: noop, reviewNewHeads: noop };
  const queuePath = join(directory, "tickets", "queue.json");
  saveQueue(queuePath, queue);
  const made = createBoard({ settings, source: createFakeTracker(), codeHost: createFakeCodeHost(), key: KEY, queuePath, choicePath: join(directory, "choice.json"), pool, now: () => clock.at, next: () => null });
  const answer = (key: string, body: Record<string, unknown>) => made.api("POST", `/api/session-asks/${key}/answer`, { body });
  return { ...made, dir: directory, clock, answer, answers: () => loadAnswers(sessionAnswersPath(directory)) };
}

test("A11-275: the session's answer is recorded for the run's declaration, and finds it again by ticket, ask and the declaration's time", async () => {
  const { answer, answers, dir } = board(queueWith(["A11-1"], waiting()));
  assert.deepEqual(await answer("A11-1", { ask: ASK, result: "  installed 0.312.0\n" }), [200, { key: "A11-1", ask: ASK, result: "installed 0.312.0", run: "at-work" }]);
  assert.deepEqual(answers().answers, [{ key: "A11-1", ask: ASK, at: AT, result: "installed 0.312.0", answeredAt: 9000, isUntold: true, escalation: "" }]);
  assert.equal(resultOf(answers(), ["A11-1"], { ask: ASK, at: AT, since: AT }), "installed 0.312.0");
  assert.equal(resultOf(answers(), ["A11-1"], { ask: ASK, at: AT + 1, since: AT + 1 }), null, "an answer given before this run started does not finish its wait");
  assert.equal(resultOf(answers(), ["A11-1"], { ask: `${ASK}!`, at: AT, since: AT }), null);
  assert.equal(resultOf(answers(), ["A11-2"], { ask: ASK, at: AT, since: AT }), null);
  assert.ok(sessionAnswersPath(dir).endsWith(join("tickets", "session-answers.json")), "kept beside the queue, in the board's tickets directory");
});

test("A11-275: an unknown run is a 404, and a run that is not waiting on exactly that ask is a 409", async () => {
  const { answer, answers } = board(queueWith(["A11-1"], waiting()));
  assert.deepEqual(await answer("A11-9", { ask: ASK, result: "ok" }), [404, { error: "the board has no run A11-9" }]);
  const other = await answer("A11-1", { ask: `${ASK} `.trim() + " again", result: "ok" });
  assert.equal(other[0], 409);
  assert.match((other[1] as ErrorBody).error, /^A11-1 is not waiting on that ask/);
  assert.deepEqual(answers().answers, [], "nothing is recorded for either");
  const idle = board(queueWith(["A11-1"], undefined));
  const [idleStatus] = await idle.answer("A11-1", { ask: ASK, result: "ok" });
  assert.equal(idleStatus, 409, "a run with no working note waits on nothing");
  const fleet = board(queueWith(["A11-1"], waiting({ waits: [{ kind: "fleetJob", id: "fj-1" }] })));
  const [fleetStatus] = await fleet.answer("A11-1", { ask: ASK, result: "ok" });
  assert.equal(fleetStatus, 409, "a run waiting on something else waits on no ask");
});

test("A11-275: a wait that has ended is not answered: the worker was woken, and declares it again", async () => {
  for (const ended of [{ woke: { at: 6000, why: "late" as const } }, { woke: { at: 6000, why: "finished" as const } }, { stalled: true }]) {
    await assertEndedWaitRefused(ended);
  }
});

test("A11-275: an empty, missing or too long result, and a missing ask, are refused with the sentence", async () => {
  const { answer, answers } = board(queueWith(["A11-1"], waiting()));
  await assert.rejects(async () => answer("A11-1", { ask: ASK, result: "  " }), /^Error: result must be one line or more saying what the session saw$/);
  await assert.rejects(async () => answer("A11-1", { ask: ASK }), /result must be/);
  await assert.rejects(async () => answer("A11-1", { ask: ASK, result: "x".repeat(MAX_RESULT_CHARS + 1) }), /^Error: result takes up to 4000 characters, you wrote 4001$/);
  await assert.rejects(async () => answer("A11-1", { result: "ok" }), /^Error: ask must be the ask: the ask field of the item in needs_attention \(detail: true\), as GET \/api\/session-asks lists it$/);
  assert.deepEqual(answers().answers, []);
  const [longestStatus] = await answer("A11-1", { ask: ASK, result: "x".repeat(MAX_RESULT_CHARS) });
  assert.equal(longestStatus, 200, "4,000 characters is the longest");
});

test("A11-275: the same answer again is accepted and changes nothing; a different result for an ask already answered is refused", async () => {
  const { answer, answers, clock } = board(queueWith(["A11-1"], waiting()));
  await answer("A11-1", { ask: ASK, result: "installed 0.312.0" });
  clock.at = 20_000;
  assert.deepEqual(await answer("A11-1", { ask: ASK, result: "installed 0.312.0" }), [200, { key: "A11-1", ask: ASK, result: "installed 0.312.0", run: "at-work" }]);
  assert.deepEqual(answers().answers.map(({ answeredAt }) => answeredAt), [9000], "the second post wrote nothing");
  const [status, body] = await answer("A11-1", { ask: ASK, result: "failed" });
  assert.equal(status, 409);
  assert.equal((body as ErrorBody).error, "A11-1 was already answered for that ask");
  assert.equal(answers().answers[0].result, "installed 0.312.0");
});

test("HEY-282: an ask sent with needs_attention's words in front is recorded as declared, and the same answer again changes nothing", async () => {
  const { answer, answers } = board(queueWith(["A11-1"], waiting()));
  const sent = { ask: `${SESSION_ASK_PREFIX}${ASK}`, result: "ok" };
  assert.deepEqual(await answer("A11-1", sent), [200, { key: "A11-1", ask: ASK, result: "ok", run: "at-work" }]);
  assert.deepEqual(await answer("A11-1", sent), [200, { key: "A11-1", ask: ASK, result: "ok", run: "at-work" }]);
  assert.deepEqual(answers().answers, [{ key: "A11-1", ask: ASK, at: AT, result: "ok", answeredAt: 9000, isUntold: true, escalation: "" }]);
});

test("HEY-282: an ask declared with those words is matched as it is", async () => {
  const own = `${SESSION_ASK_PREFIX}${ASK}`;
  const declared = board(queueWith(["A11-1"], waiting({ waits: [{ kind: "session", ask: own }] })));
  assert.deepEqual(await declared.answer("A11-1", { ask: own, result: "ok" }), [200, { key: "A11-1", ask: own, result: "ok", run: "at-work" }]);
});

test("HEY-282: the words in front of an unknown ask are still refused, naming the item's ask field", async () => {
  const { answer, answers } = board(queueWith(["A11-1"], waiting()));
  assert.deepEqual(await answer("A11-1", { ask: `${SESSION_ASK_PREFIX}another`, result: "ok" }),
    [409, { error: "A11-1 is not waiting on that ask: send the ask field of its item in needs_attention (detail: true), as GET /api/session-asks lists it" }]);
  assert.deepEqual(answers().answers, []);
});

test("HEY-405: the reply says whether the run waits now, is at work, or was already told", async () => {
  const waitingNow = board(queueWith(["A11-1"], waiting({ idleSince: AT })));
  const reply = async () => {
    const [, body] = await waitingNow.answer("A11-1", { ask: ASK, result: "ok" });
    return (body as AnswerReply).run;
  };
  assert.equal(await reply(), "waiting");
  const path = sessionAnswersPath(waitingNow.dir);
  writeFileSync(path, JSON.stringify({ answers: waitingNow.answers().answers.map((record) => ({ ...withoutKeys(record, "isUntold"), toldAt: 9500 })) }));
  assert.equal(await reply(), "told");
  const atWork = board(queueWith(["A11-1"], waiting()));
  const [, atWorkBody] = await atWork.answer("A11-1", { ask: ASK, result: "ok" });
  assert.equal((atWorkBody as AnswerReply).run, "at-work");
});

test("A11-275: an answer given by any ticket of a batch finishes the batch's wait", async () => {
  const { answer, answers } = board(queueWith(["A11-1", "A11-2"], waiting()));
  const [givenStatus] = await answer("A11-2", { ask: ASK, result: "ok" });
  assert.equal(givenStatus, 200);
  assert.equal(resultOf(answers(), ["A11-1", "A11-2"], { ask: ASK, at: AT, since: AT }), "ok", "the run's seam asks with every ticket of the run");
});

test("A11-275: a file of answers that cannot be read throws, and is never read as no answers", async () => {
  const { answer, dir } = board(queueWith(["A11-1"], waiting()));
  writeFileSync(sessionAnswersPath(dir), "{ not json");
  await assert.rejects(async () => answer("A11-1", { ask: ASK, result: "ok" }), SyntaxError);
  writeFileSync(sessionAnswersPath(dir), JSON.stringify({ answers: [{ key: "A11-1" }] }));
  await assert.rejects(async () => answer("A11-1", { ask: ASK, result: "ok" }), /is not a record of the session's answers/);
  const written = readFileSync(sessionAnswersPath(dir), "utf8");
  assert.equal(JSON.parse(written).answers.length, 1, "the unreadable file was not written over");
});

/** A port nothing listens on. */
async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((done) => probe.close(() => done()));
  return port;
}

async function assertOnlyTheBoardKeyAnswers(base: string) {
  const postStatus = async (headers: Record<string, string>): Promise<number> => {
    const response = await fetch(`${base}/api/session-asks/A11-1/answer`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ ask: ASK, result: "ok" }) });
    return response.status;
  };
  assert.equal(await postStatus({}), 401, "no key");
  assert.equal(await postStatus({ "x-ticket-token": "b".repeat(48) }), 401, "another key");
  assert.equal(await postStatus({ "x-ticket-token": KEY }), 200, "the board's key");
}

test("A11-275: the answer route answers only to the board's key", async () => {
  const port = await freePort();
  const { handle } = board(queueWith(["A11-1"], waiting()), port);
  const server = createServer((request, response) => { void handle(request, response); });
  const base = `http://127.0.0.1:${port}`;
  try {
    await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
    await assertOnlyTheBoardKeyAnswers(base);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
});

test("HEY-52: an answer keeps the escalation item its ask named, and reads back with it", async () => {
  const { answer, answers } = board(queueWith(["A11-1"], waiting({ waits: [{ kind: "session", ask: "another" }, { kind: "session", ask: ASK, escalation: "outward" }] })));
  await answer("A11-1", { ask: ASK, result: "ok" });
  assert.equal(answers().answers[0].escalation, "outward");
});
