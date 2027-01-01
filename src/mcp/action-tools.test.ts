import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../lib/test-each.ts";
import type { ViewEntry } from "../ticket-mode/board-view/view-types-and-filters.ts";
import type { ActRun, HeldRetryCase, ListedSchema } from "./action-tools.test.types.ts";
import { actionTools } from "./action-tools.ts";
import { A11_231, A11_232, A11_256, A11_256_ASK, NOW, PR_2017_RUN, queueOf } from "./board/board-cases.test.support.ts";
import { fakeBoard } from "./board/fake-board.test.support.ts";
import type { Call, Routes } from "./board/fake-board.test.support.types.ts";
import { fieldOf } from "./field-of.test.support.ts";

const CONFIG = { choice: { model: "sonnet", effort: "high" }, version: "v0.360.0" };
const QUEUED_AGAIN = queueOf([{ ...A11_231, phase: "queued", outcome: undefined }, A11_232]);
const STOPPED: ViewEntry = { ...A11_256, phase: "finished", outcome: { kind: "stopped" } };
const NO_PULL: ViewEntry = { ticket: { key: "A11-700", url: "u", branch: "b" }, phase: "finished", trackerState: "started", outcome: { kind: "needs-human", reason: "q" } };
const QUEUED_701: ViewEntry = { ticket: { key: "A11-701", url: "u", branch: "b" }, phase: "queued", trackerState: "unstarted" };
const LEFT_ON_BOARD: ViewEntry = { ...NO_PULL, ticket: { key: "A11-702", url: "u", branch: "b" } };
const TALK_SESSION: ViewEntry = { ticket: { key: "A11-703", url: "u", branch: "b" }, phase: "queued", trackerState: "started", talk: true };
const REMOVE_REFUSAL = "A11-700 is finished, not queued: Remove takes only a queued run off the queue; Dismiss takes a finished run off the board";

const ROUTES: Routes = {
  "GET /api/config": CONFIG,
  "GET /api/session-asks": { at: NOW, asks: [A11_256_ASK, { ...A11_256_ASK, key: "A11-300", ask: "first" }, { ...A11_256_ASK, key: "A11-300", ask: "second" }] },
  "POST /api/session-asks/A11-256/answer": (body) => (body.ask === A11_256_ASK.ask ? [200, { key: "A11-256", ask: body.ask, result: body.result }]
    : [409, { error: "A11-256 is not waiting on that ask: send the ask field of its item in needs_attention (detail: true), as GET /api/session-asks lists it" }]),
  "POST /api/queue": { ...queueOf([{ ...A11_232, ticket: { ...A11_232.ticket, key: "A11-800" } }]), choices: [{ key: "A11-800", outcome: "queued", model: "sonnet", effort: "high" }] },
  "POST /api/queue/A11-231/retry": QUEUED_AGAIN,
  "POST /api/queue/A11-390/respond": queueOf([{ ...PR_2017_RUN, phase: "queued" }]),
  "POST /api/queue/A11-390/approve": queueOf([PR_2017_RUN]),
  "POST /api/queue/A11-256/stop": queueOf([STOPPED]),
  "POST /api/queue/A11-700/remove": () => [409, { error: REMOVE_REFUSAL }],
  "POST /api/queue/A11-700/dismiss": queueOf([]),
  "POST /api/queue/A11-701/remove": queueOf([]),
  "POST /api/queue/A11-703/remove": queueOf([{ ...NO_PULL, ticket: TALK_SESSION.ticket }]),
  "POST /api/queue/A11-702/remove": queueOf([LEFT_ON_BOARD]),
  "POST /api/queue/A11-500/retry": () => [409, { error: "A11-500 cannot be retried: its run is still at work" }],
  "GET /api/queue/A11-390": { entry: PR_2017_RUN, runLog: [] },
  "GET /api/queue/A11-700": { entry: NO_PULL, runLog: [] },
  "GET /api/queue/A11-701": { entry: QUEUED_701, runLog: [] },
  "GET /api/queue/A11-703": { entry: TALK_SESSION, runLog: [] },
  "GET /api/queue/A11-702": { entry: LEFT_ON_BOARD, runLog: [] },
  "POST /api/paused": (body) => [200, queueOf([A11_232], { paused: body.paused === true })],
  "POST /api/queue/A11-1/decision": (body) => (body.text === "Ship it behind a flag." ? [200, { key: "A11-1", added: body.who !== "again", heading: "## Decisions (the chairman, 2026-12-04)" }]
    : [400, { error: "the decision is over 4000 characters" }]),
};

/**
 * The tool `name` over a fake board, called with `toolArguments`: its answer and the calls it sent.
 * @param name the tool's name
 * @param toolArguments the arguments the tool is called with
 * @param routes the board's routes, the default set unless a test names its own
 */
async function act(name: string, toolArguments: Record<string, unknown>, routes: Routes = ROUTES): Promise<ActRun> {
  const board = fakeBoard(routes);
  const tool = actionTools({ board }).find((each) => each.name === name);
  assert.ok(tool, name);
  return { ...(await tool.call(toolArguments)), calls: board.calls };
}

const posts = (calls: readonly Call[]) => calls.filter(({ method }) => method === "POST");

test("answer_session_ask posts the one ask the board lists for the key, with the result", async () => {
  const { text, isError, calls } = await act("answer_session_ask", { key: "A11-256", result: "doctor printed no FAIL line" });
  assert.equal(isError, undefined);
  assert.match(text, /^answered A11-256's session ask "Run `atomaut doctor`/);
  assert.deepEqual(posts(calls), [{ method: "POST", path: "/api/session-asks/A11-256/answer", body: { ask: A11_256_ASK.ask, result: "doctor printed no FAIL line" } }]);
});

testEach("answer_session_ask says where the run is, from the board's reply", [
  { name: "waiting", run: "waiting", says: "the run is waiting now, and the board wakes it with the result" },
  { name: "at work", run: "at-work", says: "the run is at work now, so the board tells it the result with its next wake after it stops" },
  { name: "already told", run: "told", says: "the run was already told this result" },
  { name: "an older board", run: undefined, says: "the board wakes the run with the result" },
], async ({ run, says }) => {
  const routes: Routes = { ...ROUTES, "POST /api/session-asks/A11-256/answer": (body) => [200, { key: "A11-256", ask: body.ask, result: body.result, ...(run !== undefined && { run }) }] };
  const { text } = await act("answer_session_ask", { key: "A11-256", result: "ok" }, routes);
  assert.ok(text.endsWith(`": ${says}`), text);
});

testEach("answer_session_ask refuses what does not match an ask, in the board's words or its own", [
  { name: "an ask the run is not waiting on: the board's 409, passed through", toolArguments: { key: "A11-256", result: "ok", ask: "something else" },
    text: "A11-256 is not waiting on that ask: send the ask field of its item in needs_attention (detail: true), as GET /api/session-asks lists it", posted: 1 },
  { name: "a key with no listed ask", toolArguments: { key: "A11-999", result: "ok" }, text: "refused: the board lists no session ask for A11-999: needs_attention lists the open ones", posted: 0 },
  { name: "a key with several asks and none named", toolArguments: { key: "A11-300", result: "ok" }, text: "refused: A11-300 has 2 session asks, so name the one you answer as ask: \"first\" or \"second\"", posted: 0 },
  { name: "no result", toolArguments: { key: "A11-256" }, text: "result must be a non-empty string", posted: 0 },
], async ({ toolArguments, text, posted }) => {
  const answer = await act("answer_session_ask", toolArguments);
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text, isError: true });
  assert.equal(posts(answer.calls).length, posted);
});

test("queue sends the keys on the person's saved choice, planned first as the page queues", async () => {
  const { text, calls } = await act("queue", { keys: ["A11-800"] });
  assert.deepEqual(posts(calls), [{ method: "POST", path: "/api/queue", body: { keys: ["A11-800"], model: "sonnet", effort: "high", plan: true, keepExisting: true } }]);
  assert.equal(text, "queued A11-800 on sonnet at high effort, planned first where unplanned; A11-800 is now queued (blocked)");
});

test("queue takes a named model and effort over the saved choice, and reads no choice when both are named", async () => {
  const one = await act("queue", { keys: ["A11-800"], effort: "low" });
  assert.deepEqual(posts(one.calls)[0].body, { keys: ["A11-800"], model: "sonnet", effort: "low", plan: true });
  const both = await act("queue", { keys: ["A11-800"], model: "opus", effort: "max", plan: false });
  assert.deepEqual(both.calls, [{ method: "POST", path: "/api/queue", body: { keys: ["A11-800"], model: "opus", effort: "max", plan: false } }]);
});

test("queue refuses an empty list of keys, and a key that is not one", async () => {
  assert.equal(await fieldOf(act("queue", { keys: [] }), "text"), "keys must be a list of one or more ticket keys");
  assert.equal(await fieldOf(act("queue", { keys: ["A11 800"] }), "text"), "keys[0] must be a ticket's key, such as A11-467");
});

testEach("retry, respond and approve call the card's route and say the run's phase after it", [
  { name: "retry", key: "A11-231", text: "retried A11-231; A11-231 is now queued (queued)" },
  { name: "respond", key: "A11-390", text: "started a round for A11-390; A11-390 is now queued (queued)" },
  { name: "approve", key: "A11-390", text: "approved A11-390; A11-390 is now finished (awaiting-review)" },
], async ({ name, key, text }) => {
  const answer = await act(name, { key });
  assert.equal(answer.text, text);
  assert.deepEqual(posts(answer.calls), [{ method: "POST", path: `/api/queue/${key}/${name}`, body: {} }]);
});

testEach<HeldRetryCase>("HEY-589: retry says what it did with a held plan", [
  { name: "attached", retried: { path: "attached", why: "The plan stands." }, text: "retried A11-231: its held plan was accepted and is attached, with no planner run; A11-231 is now queued (queued)" },
  { name: "amended", retried: { path: "amended", why: "a new Decision asks for a re-plan" }, text: "retried A11-231: a planner amends its held plan, because a new Decision asks for a re-plan; A11-231 is now queued (queued)" },
], async ({ retried, text }) => {
  const answer = await act("retry", { key: "A11-231" }, { ...ROUTES, "POST /api/queue/A11-231/retry": { ...QUEUED_AGAIN, retried } });
  assert.equal(answer.text, text);
});

test("HEY-589: retry gets the time of the model's two tries and a minute more, and respond keeps the client's own limit", async () => {
  const limits: unknown[] = [];
  const board = fakeBoard(ROUTES);
  const tools = actionTools({ board: { ...board, send: (path, body, options) => { limits.push(options?.timeoutMs); return board.send(path, body); } } });
  await tools.find((each) => each.name === "retry")?.call({ key: "A11-231" });
  await tools.find((each) => each.name === "respond")?.call({ key: "A11-390" });
  assert.deepEqual(limits, [300_000, undefined]);
});

test("a refusal from the board is the board's own sentence, as a tool error", async () => {
  const { text, isError } = await act("retry", { key: "A11-500" });
  assert.deepEqual({ text, isError }, { text: "A11-500 cannot be retried: its run is still at work", isError: true });
});

testEach("stop, remove and pause refuse without confirm: true, and send nothing", [
  { name: "stop", toolArguments: { key: "A11-256" }, text: "refused: stopping A11-256 needs confirm: true, so it is never done by a default or a guess" },
  { name: "remove", toolArguments: { key: "A11-700", confirm: false }, text: "refused: removing A11-700 needs confirm: true, so it is never done by a default or a guess" },
  { name: "dismiss", toolArguments: { key: "A11-700" }, text: "refused: dismissing A11-700 needs confirm: true, so it is never done by a default or a guess" },
  { name: "pause", toolArguments: {}, text: "refused: pausing the board needs confirm: true, so it is never done by a default or a guess" },
], async ({ name, toolArguments, text }) => {
  const answer = await act(name, toolArguments);
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text, isError: true });
  assert.deepEqual(answer.calls, []);
});

test("stop with confirm: true stops the run", async () => {
  const { text, calls } = await act("stop", { key: "A11-256", confirm: true });
  assert.equal(text, "stopped A11-256; A11-256 is now finished (cancelled)");
  assert.deepEqual(posts(calls), [{ method: "POST", path: "/api/queue/A11-256/stop", body: {} }]);
});

test("remove refuses while the ticket has an open pull request, naming it, and sends nothing", async () => {
  const { text, isError, calls } = await act("remove", { key: "A11-390", confirm: true });
  assert.equal(isError, true);
  assert.equal(text, "refused: A11-390 has an open pull request (a11ign/agent-org #2017), and removing the run would leave it with nothing to answer it: close or merge it first, or stop the run");
  assert.deepEqual(posts(calls), []);
});

test("remove with confirm: true takes a queued run off, and says so only because the board's answer no longer holds it", async () => {
  const { text, isError, calls } = await act("remove", { key: "A11-701", confirm: true });
  assert.equal(isError, undefined);
  assert.equal(text, "removed A11-701; A11-701 is no longer on the board");
  assert.deepEqual(posts(calls), [{ method: "POST", path: "/api/queue/A11-701/remove", body: {} }]);
});

test("HEY-574: remove asks for a key and a confirmation, and takes who the removal is recorded under", () => {
  const remove = actionTools({ board: fakeBoard(ROUTES) }).find((each) => each.name === "remove");
  assert.ok(remove);
  const { properties, required } = remove.inputSchema as ListedSchema;
  assert.deepEqual(required, ["key", "confirm"]);
  assert.deepEqual(Object.keys(properties), ["key", "confirm", "who"]);
  assert.deepEqual(properties.who, { type: "string", description: "the name the removal is recorded under; a person when left out" });
  assert.match(remove.description, /does not queue a removed ticket again until a person queues it/);
});

test("HEY-574: remove sends who the removal is recorded under when it is given", async () => {
  const { calls } = await act("remove", { key: "A11-701", confirm: true, who: "Ada" });
  assert.deepEqual(posts(calls).map(({ body }) => body), [{ who: "Ada" }]);
});

test("HEY-107: remove of a queued talk session is done when the finished run it replaced comes back under the same key", async () => {
  const { text, isError } = await act("remove", { key: "A11-703", confirm: true });
  assert.deepEqual({ text, isError }, { text: "removed A11-703; A11-703 is now finished (needs-you)", isError: undefined });
});

test("HEY-107: remove of a finished run is the board's own refusal, never \"removed\"", async () => {
  const { text, isError } = await act("remove", { key: "A11-700", confirm: true });
  assert.deepEqual({ text, isError }, { text: REMOVE_REFUSAL, isError: true });
});

test("HEY-107: remove against a board that answers 200 over a run it left there is refused, never \"removed\"", async () => {
  const { text, isError } = await act("remove", { key: "A11-702", confirm: true });
  assert.deepEqual({ text, isError }, { text: "refused: A11-702 is still on the board, finished (needs-you): the board did not remove it", isError: true });
});

test("HEY-107: dismiss with confirm: true posts the card's Dismiss route and says the run is off the board", async () => {
  const { text, isError, calls } = await act("dismiss", { key: "A11-700", confirm: true });
  assert.equal(isError, undefined);
  assert.equal(text, "dismissed A11-700; A11-700 is no longer on the board");
  assert.deepEqual(posts(calls), [{ method: "POST", path: "/api/queue/A11-700/dismiss", body: { refuseOpenPull: true } }]);
});

test("HEY-107: dismiss against a board that answers 200 over a run it left there is refused, never \"dismissed\"", async () => {
  const stale: Routes = { ...ROUTES, "POST /api/queue/A11-700/dismiss": queueOf([NO_PULL]) };
  const { text, isError } = await act("dismiss", { key: "A11-700", confirm: true }, stale);
  assert.deepEqual({ text, isError }, { text: "refused: A11-700 is still on the board, finished (needs-you): the board did not dismiss it", isError: true });
});

testEach("HEY-107: dismiss refuses an open pull request and a run that is not finished, and sends nothing", [
  { name: "an open pull request", key: "A11-390", text: "refused: A11-390 has an open pull request (a11ign/agent-org #2017), and dismissing the run would leave it with nothing to answer it: close or merge it first" },
  { name: "a queued run", key: "A11-701", text: "refused: A11-701 is queued, not finished: use remove for a queued run, or stop a running one first" },
], async ({ key, text }) => {
  const answer = await act("dismiss", { key, confirm: true });
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text, isError: true });
  assert.deepEqual(posts(answer.calls), []);
});

test("pause with confirm: true pauses the board, and unpause needs no confirm", async () => {
  const paused = await act("pause", { confirm: true });
  assert.equal(paused.text, "paused the board: it starts no new run; 1 queued");
  assert.deepEqual(posts(paused.calls), [{ method: "POST", path: "/api/paused", body: { paused: true } }]);
  const unpaused = await act("unpause", {});
  assert.equal(unpaused.text, "unpaused the board: it starts queued runs again; 1 queued");
  assert.deepEqual(posts(unpaused.calls), [{ method: "POST", path: "/api/paused", body: { paused: false } }]);
});

test("add_decision sends the decision to the board's decision route and says where the ticket records it", async () => {
  const { text, isError, calls } = await act("add_decision", { key: "A11-1", text: "Ship it behind a flag." });
  assert.equal(isError, undefined);
  assert.equal(text, "recorded the decision in A11-1's Decisions under \"## Decisions (the chairman, 2026-12-04)\"");
  assert.deepEqual(calls, [{ method: "POST", path: "/api/queue/A11-1/decision", body: { text: "Ship it behind a flag." } }]);
  const named = await act("add_decision", { key: "A11-1", text: "Ship it behind a flag.", who: "the chairman" });
  assert.deepEqual(named.calls[0].body, { text: "Ship it behind a flag.", who: "the chairman" });
});

test("add_decision says so when the ticket's Decisions already end with the same decision", async () => {
  const { text } = await act("add_decision", { key: "A11-1", text: "Ship it behind a flag.", who: "again" });
  assert.equal(text, "A11-1's Decisions already end with that decision under \"## Decisions (the chairman, 2026-12-04)\": nothing was written again");
});

testEach("HEY-629: add_decision says whether the ticket's live session was told", [
  { name: "told", session: { kind: "told" }, words: "; its session was told" },
  { name: "no live run", session: { kind: "no-live-run", why: "its run has finished" }, words: "; no live run was told: its run has finished" },
  { name: "not told", session: { kind: "not-told", why: "its run is starting" }, words: "; its session was not told: its run is starting" },
  { name: "a board that answers none", session: undefined, words: "" },
], async ({ session, words }) => {
  const heading = "## Decisions (the chairman, 2026-12-04)";
  const routes: Routes = { ...ROUTES, "POST /api/queue/A11-1/decision": () => [200, { key: "A11-1", added: true, heading, ...(session !== undefined && { session }) }] };
  const { text } = await act("add_decision", { key: "A11-1", text: "Yes." }, routes);
  assert.equal(text, `recorded the decision in A11-1's Decisions under "${heading}"${words}`);
});

test("HEY-207: add_decision answers an error when the board says the write did not land", async () => {
  const lost = "A11-1's Decisions do not show the decision after the write: it was not recorded";
  const answer = await act("add_decision", { key: "A11-1", text: "Yes." }, { ...ROUTES, "POST /api/queue/A11-1/decision": () => [502, { error: lost }] });
  assert.deepEqual([answer.text, answer.isError], [lost, true]);
});

testEach("add_decision refuses in the board's words or its own", [
  { name: "the board's refusal, passed through", toolArguments: { key: "A11-1", text: "x".repeat(4001) }, text: "the decision is over 4000 characters", posted: 1 },
  { name: "no text", toolArguments: { key: "A11-1" }, text: "text must be a non-empty string", posted: 0 },
  { name: "a who that is not a string", toolArguments: { key: "A11-1", text: "Yes.", who: 3 }, text: "who must be a string", posted: 0 },
  { name: "a key that is not one", toolArguments: { key: "A11 1", text: "Yes." }, text: "key must be a ticket's key, such as A11-467", posted: 0 },
], async ({ toolArguments, text, posted }) => {
  const answer = await act("add_decision", toolArguments);
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text, isError: true });
  assert.equal(posts(answer.calls).length, posted);
});

test("stop, remove, dismiss, close and pause are marked destructive; the rest are not", () => {
  const destructive = actionTools({ board: fakeBoard({}) }).filter(({ annotations }) => annotations?.destructiveHint === true).map(({ name }) => name);
  assert.deepEqual(destructive, ["stop", "remove", "dismiss", "close", "pause"]);
});

/** A fake board whose `/api/queue` answers `choices`, as the board records them (A11-543). */
const queueAnswering = (choices: unknown): Routes => ({ ...ROUTES, "POST /api/queue": { ...queueOf([A11_232]), ...(choices !== undefined && { choices }) } });
const QUEUED_ON = { key: "A11-232", outcome: "changed", model: "sonnet", effort: "high", from: { model: "opus", effort: "medium" } };

test("A11-543: queue answers a change from the record: the old choice and the new", async () => {
  const { text } = await act("queue", { keys: ["A11-232"], model: "sonnet", effort: "high" }, queueAnswering([QUEUED_ON]));
  assert.equal(text, "A11-232 was queued on opus at medium effort; now sonnet at high; A11-232 is now queued (blocked)");
});

test("A11-543: queue answers a running ticket that the change applies from its next round", async () => {
  const { text } = await act("queue", { keys: ["A11-232"], model: "sonnet", effort: "high" }, queueAnswering([{ ...QUEUED_ON, outcome: "next-round" }]));
  assert.match(text, /^A11-232's current round is on opus at medium effort; sonnet at high applies from its next round/);
});

test("A11-543: queue answers an equal choice as nothing changed, and a mix of added and changed keys in one answer", async () => {
  const same = await act("queue", { keys: ["A11-232"], model: "sonnet", effort: "high" }, queueAnswering([{ key: "A11-232", outcome: "unchanged", model: "sonnet", effort: "high" }]));
  assert.match(same.text, /^A11-232 is already queued on sonnet at high effort; nothing changed/);
  const mixed = await act("queue", { keys: ["A11-232", "A11-800"], model: "sonnet", effort: "high", plan: false }, queueAnswering([QUEUED_ON, { key: "A11-800", outcome: "queued", model: "sonnet", effort: "high" }]));
  assert.match(mixed.text, /^queued A11-800 on sonnet at high effort; A11-232 was queued on opus at medium effort; now sonnet at high/);
});

testEach("HEY-632: queue says a ticket the board had filled is now a person's", [
  { name: "on the choice it had", choice: { key: "A11-232", outcome: "unchanged", model: "sonnet", effort: "high", takenOver: true }, said: "A11-232 is already queued on sonnet at high effort" },
  { name: "on another choice", choice: { ...QUEUED_ON, takenOver: true }, said: "A11-232 was queued on opus at medium effort; now sonnet at high" },
], async ({ choice, said }) => {
  const { text } = await act("queue", { keys: ["A11-232"], model: "sonnet", effort: "high" }, queueAnswering([choice]));
  assert.equal(text, `${said}; the board had queued it, and it is now a person's ticket: it no longer waits its turn among the tickets the board queued; A11-232 is now queued (blocked)`);
});

const FINISHED_589: ViewEntry = { ...STOPPED, ticket: { ...STOPPED.ticket, key: "A11-589" }, outcome: { kind: "reviewed" }, partial: "step 1 of 2" };
const queueAnsweringFor = (entry: ViewEntry, choices: unknown): Routes => ({ ...ROUTES, "POST /api/queue": { ...queueOf([entry]), choices } });

test("HEY-106: queue answers a finished run's remaining step as queued, naming the step, and never as already queued", async () => {
  const queued: ViewEntry = { ...FINISHED_589, phase: "queued", outcome: undefined, finishedAt: undefined };
  const { text } = await act("queue", { keys: ["A11-589"] }, queueAnsweringFor(queued, [{ key: "A11-589", outcome: "next-step", model: "sonnet", effort: "high", step: { step: 2, of: 2 } }]));
  assert.match(text, /^A11-589: step 2 of 2 queued on sonnet at high effort; A11-589 is now queued/);
  assert.doesNotMatch(text, /already queued/);
});

test("HEY-106: queue answers a finished run with no step left as finished, not queued, with why, and never as already queued", async () => {
  const why = "Partial merged: step 2 of 2: the docs. It names step 2 of 2, the last, with Partial: the last step closes the ticket";
  const { text } = await act("queue", { keys: ["A11-589"] }, queueAnsweringFor(FINISHED_589, [{ key: "A11-589", outcome: "finished", model: "sonnet", effort: "high", why }]));
  assert.equal(text, `A11-589 is finished, not queued: ${why}; A11-589 is now finished (ready-to-merge)`);
  assert.doesNotMatch(text, /already queued/);
});

test("HEY-106: 'already queued' is said only of a run that is queued: an unchanged run that is running says so", async () => {
  const running: ViewEntry = { ...FINISHED_589, phase: "running", outcome: undefined, finishedAt: undefined };
  const answer = [{ key: "A11-589", outcome: "unchanged", model: "sonnet", effort: "high" }];
  const first = await act("queue", { keys: ["A11-589"] }, queueAnsweringFor(running, answer));
  assert.match(first.text, /^A11-589 is already running on sonnet at high effort; nothing changed/);
  const second = await act("queue", { keys: ["A11-589"] }, queueAnsweringFor({ ...running, phase: "queued" }, answer));
  assert.match(second.text, /^A11-589 is already queued on sonnet at high effort; nothing changed/);
});

test("A11-543: queue names no model when the board's answer holds no choices", async () => {
  const { text } = await act("queue", { keys: ["A11-232"], model: "sonnet", effort: "high" }, queueAnswering(undefined));
  assert.equal(text, "the board did not say what it recorded for A11-232; read ticket(<key>, detail) to check; A11-232 is now queued (blocked)");
  assert.doesNotMatch(text, /sonnet|opus/);
});

const PARKED: ViewEntry = { ...STOPPED, outcome: { kind: "needs-human", reason: "q" }, workspace: "w4", pane: "w4:p1" };
const CLOSE_ROUTES: Routes = { "GET /api/queue/A11-256": { entry: PARKED, runLog: [] }, "POST /api/queue/A11-256/close": queueOf([STOPPED]) };

test("HEY-5: close posts the run's close, and only with confirm: true", async () => {
  const unconfirmed = await act("close", { key: "A11-256" }, CLOSE_ROUTES);
  assert.deepEqual([unconfirmed.isError, unconfirmed.calls], [true, []]);
  assert.equal(unconfirmed.text, "refused: closing A11-256's workspace needs confirm: true, so it is never done by a default or a guess");
  const { text, isError, calls } = await act("close", { key: "A11-256", confirm: true }, CLOSE_ROUTES);
  assert.equal(isError, undefined);
  assert.match(text, /^closed the workspace of A11-256; A11-256 is now finished/);
  assert.deepEqual(posts(calls), [{ method: "POST", path: "/api/queue/A11-256/close", body: {} }]);
});

testEach("HEY-5: close refuses a run that holds no parked workspace, which the board's route would answer as done", [
  { name: "a running run", entry: { ...PARKED, phase: "running" as const, outcome: undefined }, text: "refused: A11-256 holds no finished run's workspace to close: its run is running" },
  { name: "a run already closed", entry: STOPPED, text: "refused: A11-256 holds no finished run's workspace to close: its run is finished, with no workspace" },
], async ({ entry, text }) => {
  const answer = await act("close", { key: "A11-256", confirm: true }, { "GET /api/queue/A11-256": { entry, runLog: [] } });
  assert.deepEqual({ text: answer.text, isError: answer.isError, posted: posts(answer.calls) }, { text, isError: true, posted: [] });
});

const MERGED_PR = "https://github.com/a11ign/agent-org/pull/172";
const MERGED_PARTIAL: ViewEntry = { ...STOPPED, outcome: { kind: "ready-pr", prs: [{ repo: "a11ign/agent-org", url: MERGED_PR }] }, partial: "steps 3-5 remain", pullStates: { [MERGED_PR]: "merged" } };

test("HEY-225: close on a merged partial run says to queue it", async () => {
  const answer = await act("close", { key: "A11-256", confirm: true }, { "GET /api/queue/A11-256": { entry: MERGED_PARTIAL, runLog: [] } });
  assert.deepEqual({ text: answer.text, isError: answer.isError, posted: posts(answer.calls) }, {
    text: "refused: A11-256 holds no finished run's workspace to close: its run is finished, with no workspace; A11-256's partial pull requests merged: queue it to start what remains (step 3 of 5)", isError: true, posted: [] });
});

test("HEY-225: queue words a run queued for what remains, with no step, by what merged", async () => {
  const queued: ViewEntry = { ...FINISHED_589, phase: "queued", outcome: undefined, finishedAt: undefined };
  const choice = { key: "A11-589", outcome: "next-step", model: "sonnet", effort: "high", remains: "the settings page", merged: [MERGED_PR] };
  const { text } = await act("queue", { keys: ["A11-589"] }, queueAnsweringFor(queued, [choice]));
  assert.match(text, /^A11-589: what remains queued on sonnet at high effort \(after #172\): the settings page; A11-589 is now queued/);
});

test("HEY-285: dismiss takes a new-ticket request's id, or a list of them, and says which the board would not take off", async () => {
  const routes: Routes = { "GET /api/queue": { entries: [] }, "POST /api/writer/wmxyz2cjs-2/dismiss": {}, "POST /api/writer/wmxyz2cjs-retry/dismiss": {} };
  const one = await act("dismiss", { key: "wmxyz2cjs-2", confirm: true }, routes);
  assert.deepEqual([one.text, posts(one.calls).map(({ path }) => path)], ["dismissed wmxyz2cjs-2", ["/api/writer/wmxyz2cjs-2/dismiss"]]);
  const many = await act("dismiss", { requests: ["wmxyz2cjs-retry", "wgone1", "wmxyz2cjs-2"], confirm: true }, routes);
  assert.equal(many.isError, true);
  assert.equal(many.text, "dismissed wmxyz2cjs-retry, wmxyz2cjs-2. not dismissed: wgone1: no route POST /api/writer/wgone1/dismiss");
  const unconfirmed = await act("dismiss", { requests: ["wmxyz2cjs-retry"] }, routes);
  assert.deepEqual([unconfirmed.isError, unconfirmed.calls], [true, []]);
});

test("HEY-285: dismiss reads a ticket key that looks like a request id as the ticket's, when the queue holds it", async () => {
  const routes: Routes = { "GET /api/queue": { entries: [{ ticket: { key: "website-12" } }] } };
  const answer = await act("dismiss", { key: "website-12", confirm: true }, routes);
  assert.deepEqual(posts(answer.calls).filter(({ path }) => path.startsWith("/api/writer/")), []);
});

test("HEY-674: add_decision sends the findings and says which were taken", async () => {
  const routes = { ...ROUTES, "POST /api/queue/A11-1/decision": { key: "A11-1", added: true, heading: "## Decisions (x)", findings: ["found:A11-2:bb"] } };
  const { text, calls } = await act("add_decision", { key: "A11-1", text: "Take it.", findings: ["found:A11-2:bb"] }, routes);
  assert.match(text, /\ntaken from the queue \(1\): found:A11-2:bb$/);
  assert.deepEqual(calls[0].body, { text: "Take it.", findings: ["found:A11-2:bb"] });
});
