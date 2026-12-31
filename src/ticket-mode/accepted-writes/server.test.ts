import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { createOutsideClient } from "../outside-calls/outside-client.ts";
import { ServiceUnavailableError } from "../outside-calls/outside-client/service-unavailable.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { deferred } from "./deferred.ts";
import type { ErrorBody, NotYetBody } from "./keeper.types.ts";
import type { Accepted, AnswerOf, FailureMaker, FaultState, FiledTicket, PostedComment, QueueAnswerBody, RemoteMethod, SearchOptions } from "./server.types.ts";
import { until } from "./until.test.support.ts";

const WITHIN_MS = 25;
const noop = () => {};

/**
 * The HTTP status a board answer carries, once it is made.
 * @param answer makes the answer
 */
const statusOf = async (answer: AnswerOf): Promise<number> => {
  const [status] = await answer();
  return status;
};

/**
 * The body a board answer carries, once it is made.
 * @param answer makes the answer
 */
const bodyOf = async (answer: AnswerOf): Promise<unknown> => {
  const [, body] = await answer();
  return body;
};

/**
 * The keys of the entries of a queue answer's body.
 * @param body the body of the answer
 */
const keysOf = (body: unknown): string[] => (body as QueueAnswerBody).entries.map((each) => each.ticket.key);

const descriptionOf = (tracker: ReturnType<typeof flakyTracker>): string => present(tracker.fake.ticketOf("HEY-1"), "the ticket HEY-1 in the fake tracker").description;
const decisionsIn = (tracker: ReturnType<typeof flakyTracker>): number => descriptionOf(tracker).match(/\*\*Decision:\*\*/g)?.length ?? 0;

type Tracker = ReturnType<typeof flakyTracker>;
type Case = Readonly<{ name: string; path: string; body: Record<string, unknown>; call: string; lose: string; effects: (tracker: Tracker, board: ReturnType<typeof boardOver>) => number; arrange?: (tracker: Tracker) => Promise<unknown> }>;

const relation = { other: "HEY-2", kind: "blocks", reason: "it must land first", who: "Dana", confirm: true };
const KEPT: readonly Case[] = [
  { name: "queue", path: "/api/queue", body: { keys: ["HEY-1"], model: "sonnet", effort: "high" }, call: "queue HEY-1", lose: "read", effects: (_, { board }) => board.store.get().entries.length },
  { name: "add_decision", path: "/api/queue/HEY-1/decision", body: { text: "Ship it.", who: "Dana" }, call: "add_decision HEY-1", lose: "updateTicketText", effects: decisionsIn },
  { name: "comment", path: "/api/tracker/HEY-1/comment", body: { body: "Looks right.", confirm: true }, call: "comment HEY-1", lose: "comment", effects: (tracker) => tracker.posted.length },
  { name: "set_state", path: "/api/tracker/HEY-1/state", body: { state: "Done", reason: "merged", who: "Dana", confirm: true }, call: "set_state HEY-1", lose: "setState",
    effects: (tracker) => (present(tracker.fake.ticketOf("HEY-1"), "the ticket HEY-1 in the fake tracker").status === "Done" ? decisionsIn(tracker) : 0) },
  { name: "link", path: "/api/tracker/HEY-1/link", body: relation, call: "link HEY-1", lose: "link", effects: (tracker) => tracker.fake.relations.length * decisionsIn(tracker) },
  { name: "unlink", path: "/api/tracker/HEY-1/unlink", body: relation, call: "unlink HEY-1", lose: "unlink", arrange: (tracker) => tracker.fake.link("HEY-1", "HEY-2", "blocks"),
    effects: (tracker) => (tracker.fake.relations.length === 0 ? decisionsIn(tracker) : 0) },
  { name: "file_ticket", path: "/api/tracker/tickets", body: { title: "A new one", description: "What is wrong.", who: "Dana", confirm: true }, call: 'file_ticket "A new one"', lose: "createTicket", effects: (tracker) => tracker.filed.length },
];

/** `each` case under way: its tracker and board, which tries again every `waitMs`, and the call, made again by each use. */
async function begin(each: Case, waitMs?: number) {
  const tracker = flakyTracker();
  await each.arrange?.(tracker);
  const run = boardOver(tracker, undefined, waitMs);
  const send = () => run.post(each.path, each.body);
  return { tracker, run, send, done: () => until(async () => await statusOf(send) !== 202), effects: () => each.effects(tracker, run) };
}

/** A fake tracker every call to which is a Linear call, which the test can hold, fail, or apply and lose the answer of. */
function flakyTracker() {
  const fake = createFakeTracker([fakeTicket("HEY-1", { description: "Intro.\n" }), fakeTicket("HEY-2")]);
  fake.setFiling({ teams: ["FAKE"] });
  const client = createOutsideClient({ retryWaitsMs: [], breakerFailures: 1000, attemptMs: { linear: 3000, github: 3000, herdr: 3000 } });
  const state: FaultState = { fault: "none", lose: null };
  let gate = deferred();
  const posted: PostedComment[] = [];
  const filed: FiledTicket[] = [];
  const failures: Readonly<Record<string, FailureMaker>> = {
    network: () => Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }),
    503: () => Object.assign(new Error("Linear answered 503"), { status: 503 }),
    breaker: () => new ServiceUnavailableError({ service: "linear", failures: 10, until: Date.now() }),
  };
  const through = <A extends unknown[], T>(name: string, method: RemoteMethod<A, T>): RemoteMethod<A, T> => (...arguments_: A): Promise<T> =>
    client.call("linear", async () => {
      if (state.fault === "held") await gate.promise;
      else if (state.fault !== "none") throw failures[state.fault]();
      const answer = await method(...arguments_);
      if (state.lose !== name) return answer;
      state.lose = null;
      throw failures.network();
    });
  const comment = async (key: string, body: string): Promise<void> => {
    await fake.comment(key, body);
    posted.push({ key, body, createdAt: new Date().toISOString() });
  };
  const createTicket: TicketSource["createTicket"] = async (input) => {
    const made = await fake.createTicket(input);
    filed.push({ key: made.key, createdAt: new Date().toISOString() });
    return made;
  };
  const dated = async (text: string, options?: SearchOptions) => {
    const found = await fake.search(text, options);
    return found.map((ticket) => ({ ...ticket, createdAt: filed.find(({ key }) => key === ticket.key)?.createdAt }));
  };
  const source: TicketSource = { ...fake,
    read: through("read", fake.read), me: through("me", fake.me), search: through("search", dated), blockers: through("blockers", fake.blockers),
    readComments: through("readComments", async (key: string) => ({ comments: posted.filter((each) => each.key === key).map(({ body, createdAt }) => ({ author: "Dana", body, createdAt })), complete: true })),
    updateTicketText: through("updateTicketText", fake.updateTicketText), comment: through("comment", comment), createTicket: through("createTicket", createTicket),
    setState: through("setState", fake.setState), link: through("link", fake.link), unlink: through("unlink", fake.unlink) };
  const answering = (): void => {
    state.fault = "none";
    gate.resolve();
    gate = deferred();
  };
  return { fake, source, state, posted, filed, answering };
}

/** A board over `tracker` in `directory`, which tries an accepted write again every `waitMs`. */
function boardOver(tracker: ReturnType<typeof flakyTracker>, directory: string = temporaryDirectory("accepted-writes-"), waitMs = 15) {
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { port: 4747 } });
  const pool = { tick: async () => {}, stop: noop, close: async () => {}, dismiss: async () => {}, remove: async () => {}, respond: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {},
    watchFeedback: noop, releaseReviewers: noop, retargetStacked: noop, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: noop, stopWriterRun: noop, reviewNewHeads: noop, answer: async () => ({ written: true as const, delivered: false }) };
  const board = createBoard({ settings, source: tracker.source, codeHost: createFakeCodeHost(), key: "a".repeat(48), queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool,
    writeLimits: { waitsMs: [waitMs], searchPauseMs: waitMs } });
  const post = (path: string, body: Record<string, unknown>, within: number | null = WITHIN_MS) =>
    board.api("POST", path, { body, query: new URLSearchParams(within === null ? {} : { answerWithin: String(within) }) });
  return { board, post, directory };
}

testEach("HEY-272: a tracker that does not answer in time: the board answers 202 naming Linear, a repeat starts nothing, and the write is done once", KEPT, async (each) => {
  const { tracker, send, done, effects } = await begin(each);
  tracker.state.fault = "held";
  const [status, body] = await send();
  assert.equal(status, 202);
  assert.ok((body as NotYetBody).notYet.startsWith(`not yet: ${each.call} is accepted, not done. Linear has not answered for `), JSON.stringify(body));
  assert.equal(await statusOf(send), 202);
  tracker.answering();
  await done();
  const [after, answer] = await send();
  assert.deepEqual([after, typeof (answer as Accepted).accepted?.finishedAt, effects()], [200, "number", 1]);
});

testEach("HEY-272: a failing tracker (a network error, a 503, an open breaker): the write is accepted and done once when it answers again",
  KEPT.flatMap((each) => (["network", "503", "breaker"] as const).map((fault) => ({ ...each, name: `${each.name}, ${fault}`, fault }))), async (each) => {
    const { tracker, send, done, effects } = await begin(each);
    tracker.state.fault = each.fault;
    assert.equal(await statusOf(send), 202);
    tracker.answering();
    await done();
    assert.deepEqual([await statusOf(send), effects()], [200, 1]);
  });

testEach("HEY-272: an answer lost after the tracker applied the write still ends with one effect", KEPT, async (each) => {
  const { tracker, send, done, effects } = await begin(each);
  tracker.state.lose = each.lose;
  await send();
  await done();
  assert.deepEqual([await statusOf(send), effects()], [200, 1]);
});

testEach("HEY-272: a restart between acceptance and finish still ends with one effect", KEPT, async (each) => {
  const { tracker, run, send } = await begin(each, 60_000);
  tracker.state.fault = "network";
  assert.equal(await statusOf(send), 202);
  tracker.answering();
  const restarted = boardOver(tracker, run.directory);
  restarted.board.resumeWrites();
  const again = () => restarted.post(each.path, each.body);
  await until(async () => await statusOf(again) !== 202);
  assert.deepEqual([await statusOf(again), each.effects(tracker, restarted)], [200, 1]);
});

const DECIDE = KEPT[1];

test("HEY-272: someone else's decision that lands before the retry does not bring a second entry", async () => {
  const { tracker, send, done } = await begin(DECIDE, 150);
  tracker.state.lose = "updateTicketText";
  assert.equal(await statusOf(send), 202);
  await tracker.fake.updateTicketText("HEY-1", { description: `${descriptionOf(tracker)}* **Decision:** Test it first.\n` });
  await done();
  assert.equal(decisionsIn(tracker), 2);
});

test("HEY-272: a refusal that comes late ends the write, and is what a repeat answers", async () => {
  const tracker = flakyTracker();
  const { post } = boardOver(tracker);
  const move = () => post("/api/tracker/HEY-1/state", { state: "Nowhere", reason: "typo", who: "Dana", confirm: true });
  tracker.state.fault = "network";
  assert.equal(await statusOf(move), 202);
  tracker.answering();
  await until(async () => await statusOf(move) !== 202);
  const [status, body] = await move();
  assert.equal(status, 502);
  assert.match((body as ErrorBody).error, /no state named Nowhere/);
});

test("HEY-272: a request that does not say how long it waits is answered as before", async () => {
  const tracker = flakyTracker();
  const { post } = boardOver(tracker);
  tracker.state.fault = "503";
  assert.deepEqual(await post("/api/queue/HEY-1/decision", { text: "Ship it." }, null), [503, { error: "could not read HEY-1 from the tracker (Linear answered 503): nothing was recorded" }]);
});

test("HEY-272: a queued parent's quick answer keeps the whole queue, so its sub-issues are not said to be gone, and so does the held one", async () => {
  const tracker = flakyTracker();
  tracker.fake.seed(fakeTicket("HEY-1", { children: ["HEY-2"] }));
  const { post } = boardOver(tracker);
  const queue = () => post("/api/queue", { keys: ["HEY-1"], model: "sonnet", effort: "high" }, 1000);
  assert.deepEqual(keysOf(await bodyOf(queue)), ["HEY-2"]);
  tracker.state.fault = "held";
  tracker.fake.seed(fakeTicket("HEY-3", { children: ["HEY-4"] }));
  tracker.fake.seed(fakeTicket("HEY-4"));
  const later = () => post("/api/queue", { keys: ["HEY-3"], model: "sonnet", effort: "high" });
  assert.equal(await statusOf(later), 202);
  tracker.answering();
  await until(async () => await statusOf(later) !== 202);
  assert.deepEqual(keysOf(await bodyOf(later)), ["HEY-4"]);
});

test("HEY-272: a repeated filing over a search that does not date its tickets files nothing again", async () => {
  const tracker = flakyTracker();
  const undated: TicketSource = { ...tracker.source, search: tracker.fake.search };
  const { post } = boardOver({ ...tracker, source: undated });
  const file = () => post("/api/tracker/tickets", { title: "A new one", description: "What is wrong.", who: "Dana", confirm: true });
  tracker.state.lose = "createTicket";
  await file();
  await until(async () => await statusOf(file) !== 202);
  const [status, body] = await file();
  assert.deepEqual([status, tracker.filed.length], [502, 1]);
  assert.match((body as ErrorBody).error, /was not filed again: look for the ticket/);
});
