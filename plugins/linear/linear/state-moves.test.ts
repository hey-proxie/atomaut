// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `fetch` and `security` are injected; nothing reaches Linear or the Keychain
/**
 * The Linear source's state moves: moveToWorkingState, restoreState and complete, and undoAutomaticCompletion with the completion it reads.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { completionOf, linearSource } from "../linear.ts";
import { linear, done, notDone, working, finishable, moved, commented, withoutId, completedWith, move, GITHUB_BOT } from "./linear-fixture.ts";

test("moveToWorkingState() moves a ticket not yet started, a planned one included, to the working state, and says what it moved from", async () => {
  for (const [type, name] of [["unstarted", "Planned"], ["backlog", "Backlog"], ["triage", "Triage"]]) await assertMovedToWorking(type, name);
});

/** Checks that a ticket in the state `name`, of `type`, is moved to In Progress. */
async function assertMovedToWorking(type: string, name: string): Promise<void> {
  const { fetch, requests } = linear([working(type, name), done]);
  assert.deepEqual(await linearSource({ key: "k", fetch }).moveToWorkingState!("NBF-1", "In Progress"), { moved: { from: name, to: "In Progress" }, note: null }, type);
  const update = requests.map((r) => JSON.parse(String(r.init.body))).find((b) => /issueUpdate/.test(b.query));
  assert.deepEqual(update?.variables, { id: "uuid-1", stateId: "s-progress" }, type);
}

test("moveToWorkingState() leaves a ticket already started or finished where it is, and records no move", async () => {
  for (const [type, name] of [["started", "In Review"], ["completed", "Done"]]) await assertNotMovedToWorking(type, name);
});

/** Checks that a ticket in the state `name`, of `type`, is only read. */
async function assertNotMovedToWorking(type: string, name: string): Promise<void> {
  const { fetch, requests } = linear([working(type, name)]);
  assert.deepEqual(await linearSource({ key: "k", fetch }).moveToWorkingState!("NBF-1", "In Progress"), { moved: null, note: null });
  assert.equal(requests.length, 1, `${type}: only read`);
}

test("moveToWorkingState() keeps the ticket's state when its team has no state of that name, and says so", async () => {
  const { fetch, requests } = linear([working("unstarted", "Planned")]);
  assert.deepEqual(await linearSource({ key: "k", fetch }).moveToWorkingState!("NBF-1", "Doing"), { moved: null, note: "NBF-1's team has no state named Doing, so it stays in Planned" });
  assert.equal(requests.length, 1);
});

test("restoreState() moves a ticket back to the state the board moved it out of, while it is still in the state the board moved it to", async () => {
  const { fetch, requests } = linear([working("started", "In Progress"), done]);
  assert.equal(await linearSource({ key: "k", fetch }).restoreState!("NBF-1", { from: "Planned", to: "In Progress" }), null);
  const update = requests.map((r) => JSON.parse(String(r.init.body))).find((b) => /issueUpdate/.test(b.query));
  assert.deepEqual(update?.variables, { id: "uuid-1", stateId: "s-planned" });
});

test("restoreState() leaves a ticket a person has moved since where it is, and changes nothing", async () => {
  for (const [type, name] of [["completed", "Done"], ["started", "In Review"]]) await assertNotRestored(type, name);
});

/** Checks that restoring leaves a ticket a person moved to `name`, of `type`, where it is. */
async function assertNotRestored(type: string, name: string): Promise<void> {
  const { fetch, requests } = linear([working(type, name)]);
  assert.equal(await linearSource({ key: "k", fetch }).restoreState!("NBF-1", { from: "Planned", to: "In Progress" }), null, name);
  assert.equal(requests.length, 1, `${name}: only read`);
}

test("restoreState() keeps the ticket where it is when its team has no state it came from, and says so", async () => {
  const { fetch, requests } = linear([working("started", "In Progress")]);
  assert.equal(await linearSource({ key: "k", fetch }).restoreState!("NBF-1", { from: "Doing", to: "In Progress" }), "NBF-1's team has no state named Doing, so it stays in In Progress");
  assert.equal(requests.length, 1);
});

test("restoreState() says so, and moves nothing, when Linear has no ticket by that key, so the run it belongs to can leave the board", async () => {
  const { fetch, requests } = linear([{ data: { issues: { nodes: [] } } }]);
  assert.equal(await linearSource({ key: "k", fetch }).restoreState!("NBF-1", { from: "Planned", to: "In Progress" }), "Linear matched no ticket for NBF-1 (filter: team key NBF, number 1, archived tickets included), so nothing was put back to Planned");
  assert.equal(requests.length, 1, "only read");
});

test("a restore Linear answers with success false is a refusal, not a restore", async () => {
  const { fetch } = linear([working("started", "In Progress"), notDone]);
  await assert.rejects(linearSource({ key: "k", fetch }).restoreState!("NBF-1", { from: "Planned", to: "In Progress" }), /Linear did not move NBF-1 to Planned/);
});

test("moveToWorkingState() says so when Linear has no ticket by that key", async () => {
  const { fetch } = linear([{ data: { issues: { nodes: [] } } }]);
  await assert.rejects(linearSource({ key: "k", fetch }).moveToWorkingState!("NBF-404", "In Progress"), /Linear matched no ticket for NBF-404 \(filter: team key NBF, number 404, archived tickets included\)/);
});

test("a state move Linear answers with success false is a refusal, not a move", async () => {
  const { fetch } = linear([working("unstarted", "Planned"), notDone]);
  await assert.rejects(linearSource({ key: "k", fetch }).moveToWorkingState!("NBF-1", "In Progress"), /Linear did not move NBF-1 to In Progress/);
});

test("A11-92: complete() moves a started ticket to its team's completed state, and posts the comment on it", async () => {
  const { fetch, requests } = linear([finishable("started", "In Progress"), moved, commented]);
  assert.equal(await linearSource({ key: "k", fetch }).complete!("NBF-1", "PR merged without closing NBF-1"), null);
  const bodies = requests.map((r) => JSON.parse(String(r.init.body)));
  assert.deepEqual(bodies[1].variables, { id: "uuid-1", stateId: "s-done" }, "moved to the completed state");
  assert.deepEqual(withoutId(bodies[2].variables), { issueId: "uuid-1", body: "PR merged without closing NBF-1" }, "the comment is on the ticket");
  assert.match(bodies[2].query, /commentCreate/);
});

test("A11-92: complete() takes the completed state listed first by position when a team has more than one", async () => {
  const { fetch, requests } = linear([finishable("unstarted", "Planned", [{ id: "s-late", name: "Shipped", position: 9 }, { id: "s-early", name: "Done", position: 4 }]), moved, commented]);
  await linearSource({ key: "k", fetch }).complete!("NBF-1", "c");
  assert.deepEqual(JSON.parse(String(requests[1].init.body)).variables, { id: "uuid-1", stateId: "s-early" });
});

test("A11-92: complete() leaves a ticket Linear or a person has finished, canceled or marked a duplicate alone, with no move and no comment", async () => {
  for (const type of ["completed", "canceled", "duplicate"]) await assertNotCompleted(type);
});

/** Checks that completing a ticket already in a `type` state only reads it. */
async function assertNotCompleted(type: string): Promise<void> {
  const { fetch, requests } = linear([finishable(type, "Done")]);
  assert.equal(await linearSource({ key: "k", fetch }).complete!("NBF-1", "c"), null, type);
  assert.equal(requests.length, 1, `${type}: only read`);
}

test("A11-92: complete() says so, and moves and posts nothing, when its team has no completed state", async () => {
  const { fetch, requests } = linear([finishable("started", "In Progress", [])]);
  assert.equal(await linearSource({ key: "k", fetch }).complete!("NBF-1", "c"), "NBF-1's team has no completed state, so it stays in In Progress");
  assert.equal(requests.length, 1);
});

test("A11-92: complete() is refused when Linear answers success false to the move or to the comment", async () => {
  const refusedMove = linear([finishable("started", "In Progress"), { data: { issueUpdate: { success: false } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: refusedMove.fetch }).complete!("NBF-1", "c"), /Linear did not move NBF-1 to Done/);
  const refusedComment = linear([finishable("started", "In Progress"), moved, { data: { commentCreate: { success: false } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: refusedComment.fetch }).complete!("NBF-1", "c"), /Linear did not post a comment on NBF-1/);
});

test("A11-178: undoAutomaticCompletion() moves a ticket the integration completed back to the state it left, then posts the comment, and says what it moved", async () => {
  const { fetch, requests } = linear([completedWith([move("2026-10-23T17:02:01Z", { botActor: GITHUB_BOT })]), done, { data: { commentCreate: { success: true } } }]);
  assert.deepEqual(await linearSource({ key: "k", fetch }).undoAutomaticCompletion!("NBF-1", "put back"), { reopened: { from: "In Progress", to: "Done" }, by: "integration", note: null });
  const sent = requests.map((r) => JSON.parse(String(r.init.body)));
  assert.deepEqual(sent[1].variables, { id: "uuid-1", stateId: "s-progress" }, "the move back is to the state the history says it left, by id");
  assert.deepEqual(withoutId(sent[2].variables), { issueId: "uuid-1", body: "put back" }, "and the comment follows the move");
  assert.match(sent[0].query, /history\(first: 100\)/, "the history is read with the ticket, in the one request");
});

test("A11-178: undoAutomaticCompletion() leaves a completion a person made alone: no move, no comment", async () => {
  const { fetch, requests } = linear([completedWith([move("2026-10-23T17:02:01Z", { actor: { id: "u-1" } })])]);
  assert.deepEqual(await linearSource({ key: "k", fetch }).undoAutomaticCompletion!("NBF-1", "put back"), { reopened: null, by: "person", note: null });
  assert.equal(requests.length, 1, "only read");
});

test("A11-178: undoAutomaticCompletion() answers none for a ticket that is not completed, and changes nothing", async () => {
  const { fetch, requests } = linear([completedWith([], { id: "s-progress", type: "started", name: "In Progress" })]);
  assert.deepEqual(await linearSource({ key: "k", fetch }).undoAutomaticCompletion!("NBF-1", "put back"), { reopened: null, by: "none", note: null });
  assert.equal(requests.length, 1);
});

const names = async (moves: unknown[]) => linearSource({ key: "k", fetch: linear([completedWith(moves)]).fetch }).undoAutomaticCompletion!("NBF-1", "put back");

test("A11-178: undoAutomaticCompletion() says so and moves nothing when the history names nobody, or not the state the ticket left, or the team no longer has it", async () => {
  assert.deepEqual(await names([]), { reopened: null, by: "unknown", note: "Linear's history does not say who moved NBF-1 to Done" });
  assert.deepEqual(await names([move("2026-10-23T17:02:01Z")]), { reopened: null, by: "unknown", note: "Linear's history does not say who moved NBF-1 to Done" });
  assert.deepEqual(await names([move("2026-10-23T17:02:01Z", { botActor: GITHUB_BOT, fromState: null })]),
    { reopened: null, by: "integration", note: "Linear's history does not say which state NBF-1 was in before Done" });
  assert.deepEqual(await names([move("2026-10-23T17:02:01Z", { botActor: GITHUB_BOT, fromState: { id: "s-gone", name: "In Review" } })]),
    { reopened: null, by: "integration", note: "NBF-1's team has no state In Review any more, so it stays in Done" });
});

test("A11-178: undoAutomaticCompletion() is refused when Linear has no ticket by that key, or answers success false to the move or the comment", async () => {
  await assert.rejects(linearSource({ key: "k", fetch: linear([{ data: { issues: { nodes: [] } } }]).fetch }).undoAutomaticCompletion!("NBF-404", "c"), /Linear matched no ticket for NBF-404 \(filter: team key NBF, number 404, archived tickets included\)/);
  const integration = [move("2026-10-23T17:02:01Z", { botActor: GITHUB_BOT })];
  const notMoved = linear([completedWith(integration), notDone]);
  await assert.rejects(linearSource({ key: "k", fetch: notMoved.fetch }).undoAutomaticCompletion!("NBF-1", "c"), /Linear did not move NBF-1 to In Progress/);
  const noComment = linear([completedWith(integration), done, { data: { commentCreate: { success: false } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: noComment.fetch }).undoAutomaticCompletion!("NBF-1", "c"),
    /Linear did not post a comment on NBF-1/);
});

test("A11-178: completionOf reads the NEWEST move into the state the ticket is in, whatever order Linear lists them, and a person's move wins over a bot named beside it", () => {
  const first = move("2026-10-23T10:00:00Z", { botActor: GITHUB_BOT });
  const later = move("2026-10-23T18:00:00Z", { actor: { id: "u-1" }, fromState: { id: "s-todo", name: "Todo" } });
  assert.deepEqual(completionOf([later, first], "s-done"), { by: "person", from: { id: "s-todo", name: "Todo" } }, "a person completed it again after the integration did");
  assert.deepEqual(completionOf([first, later], "s-done"), { by: "person", from: { id: "s-todo", name: "Todo" } });
  assert.equal(completionOf([move("2026-10-23T18:00:00Z", { actor: { id: "u-1" }, botActor: GITHUB_BOT })], "s-done").by, "person");
  assert.equal(completionOf([move("2026-10-23T18:00:00Z", { botActor: GITHUB_BOT, toState: { id: "s-other" } })], "s-done").by, "unknown", "a move into another state says nothing of this one");
  assert.equal(completionOf([{ ...first, toState: null }], "s-done").by, "unknown", "a history entry that moved no state says nothing");
});
