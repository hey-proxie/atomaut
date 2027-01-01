import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { mcpRoutes } from "../../ticket-mode/board-routes/mcp-routes.ts";
import { boardClientOf } from "../board/board-client.ts";
import { fakeBoard, serveFakeBoard } from "../board/fake-board.test.support.ts";
import type { InputSchemaRequired, Routes, ServedUse } from "../board/fake-board.test.support.types.ts";
import { boardTools } from "../server.ts";
import { trackerTools } from "./tracker-tools.ts";
import type { CalledTool } from "./tracker-tools.types.ts";

const KEY = "k".repeat(48);
const NOW = new Date(2026, 11, 4, 12).getTime();

const ROUTES: Routes = {
  "POST /api/tracker/tickets": (body) => [200, { key: "A11-482", url: "https://linear.app/a11ign/issue/A11-482", team: "A11", label: "Ticket mode", title: body.title, heading: "## Decisions (the chairman, 2026-12-04)" }],
  "POST /api/tracker/A11-1/comment": { key: "A11-1" },
  "POST /api/tracker/A11-1/state": (body) => [200, { key: "A11-1", from: body.state === "Todo" ? "Todo" : "In Progress", to: body.state, heading: "h" }],
  "POST /api/tracker/A11-1/link": (body) => [200, { key: "A11-1", other: body.other, kind: body.kind, added: body.reason !== "again", heading: "h" }],
  "POST /api/tracker/A11-1/unlink": (body) => [200, { key: "A11-1", other: body.other, kind: body.kind, removed: body.reason !== "none there", heading: "h" }],
  "POST /api/tracker/A11-9/state": () => [502, { error: "the decision was recorded in A11-9's Decisions under \"h\", but the tracker did not move A11-9 to Shipped: A11-9's team has no state named Shipped" }],
};

/**
 * The tool `name` over a fake board, called with `arguments_`: its answer and the calls it sent.
 * @param name the tool's name
 * @param arguments_ the arguments the tool is called with
 * @param routes what the fake board answers
 */
async function call(name: string, arguments_: Record<string, unknown>, routes: Routes = ROUTES): Promise<CalledTool> {
  const board = fakeBoard(routes);
  const tool = trackerTools({ board }).find((each) => each.name === name);
  assert.ok(tool, name);
  return { ...(await tool.call(arguments_)), calls: board.calls };
}

testEach("each tracker tool sends its write to the board's tracker route with confirm, and answers one line", [
  { name: "file_ticket", args: { title: "chore(mcp): check", description: "Cancel me.", priority: "low", parent: "A11-475", who: "the chairman", confirm: true },
    path: "/api/tracker/tickets", body: { title: "chore(mcp): check", description: "Cancel me.", priority: "low", parent: "A11-475", who: "the chairman", confirm: true },
    text: "filed A11-482 \"chore(mcp): check\" in A11 with label Ticket mode: https://linear.app/a11ign/issue/A11-482" },
  { name: "file_ticket", args: { title: "t", description: "d", confirm: true }, path: "/api/tracker/tickets", body: { title: "t", description: "d", priority: "none", confirm: true },
    text: "filed A11-482 \"t\" in A11 with label Ticket mode: https://linear.app/a11ign/issue/A11-482" },
  { name: "comment", args: { key: "A11-1", body: "Still red.", confirm: true }, path: "/api/tracker/A11-1/comment", body: { body: "Still red.", confirm: true }, text: "commented on A11-1" },
  { name: "set_state", args: { key: "A11-1", state: "Canceled", reason: "superseded", who: "the chairman", confirm: true }, path: "/api/tracker/A11-1/state",
    body: { state: "Canceled", reason: "superseded", who: "the chairman", confirm: true }, text: "moved A11-1 from In Progress to Canceled; recorded the decision" },
  { name: "set_state", args: { key: "A11-1", state: "Todo", reason: "back", confirm: true }, path: "/api/tracker/A11-1/state", body: { state: "Todo", reason: "back", confirm: true },
    text: "A11-1 is already in Todo: nothing was moved; recorded the decision" },
  { name: "link", args: { key: "A11-1", other: "A11-2", kind: "blocks", reason: "needs it", confirm: true }, path: "/api/tracker/A11-1/link",
    body: { other: "A11-2", kind: "blocks", reason: "needs it", confirm: true }, text: "A11-1 blocks A11-2; recorded the decision" },
  { name: "link", args: { key: "A11-1", other: "A11-2", kind: "duplicate", reason: "again", confirm: true }, path: "/api/tracker/A11-1/link",
    body: { other: "A11-2", kind: "duplicate", reason: "again", confirm: true }, text: "already linked: A11-1 is a duplicate of A11-2; recorded the decision" },
  { name: "unlink", args: { key: "A11-1", other: "A11-425", kind: "blocks", reason: "A11-425 is canceled", who: "the chairman", confirm: true }, path: "/api/tracker/A11-1/unlink",
    body: { other: "A11-425", kind: "blocks", reason: "A11-425 is canceled", who: "the chairman", confirm: true }, text: "removed: A11-1 blocks A11-425; recorded the decision" },
  { name: "unlink", args: { key: "A11-1", other: "A11-2", kind: "related", reason: "none there", confirm: true }, path: "/api/tracker/A11-1/unlink",
    body: { other: "A11-2", kind: "related", reason: "none there", confirm: true }, text: "no relation: A11-1 is related to A11-2 was not in the tracker, so nothing was removed; recorded the decision" },
], async ({ name, args: arguments_, path, body, text }) => {
  const answer = await call(name, arguments_);
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text, isError: undefined });
  assert.deepEqual(answer.calls, [{ method: "POST", path, body }]);
});

testEach("each tracker tool refuses without confirm: true, sending nothing", [
  { name: "file_ticket", args: { title: "t", description: "d" }, said: "refused: filing \"t\" needs confirm: true, so it is never done by a default or a guess" },
  { name: "comment", args: { key: "A11-1", body: "b", confirm: false }, said: "refused: commenting on A11-1 needs confirm: true, so it is never done by a default or a guess" },
  { name: "set_state", args: { key: "A11-1", state: "Done", reason: "r" }, said: "refused: moving A11-1 to Done needs confirm: true, so it is never done by a default or a guess" },
  { name: "link", args: { key: "A11-1", other: "A11-2", kind: "related", reason: "r" }, said: "refused: recording that A11-1 is related to A11-2 needs confirm: true, so it is never done by a default or a guess" },
  { name: "unlink", args: { key: "A11-1", other: "A11-2", kind: "blocks", reason: "r", confirm: false }, said: "refused: removing the relation A11-1 blocks A11-2 needs confirm: true, so it is never done by a default or a guess" },
], async ({ name, args: arguments_, said }) => {
  const answer = await call(name, arguments_);
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text: said, isError: true });
  assert.deepEqual(answer.calls, []);
});

testEach("a malformed argument is refused by name, sending nothing", [
  { name: "file_ticket", args: { title: "t", description: "d", priority: "p1", confirm: true }, said: /^priority must be one of urgent, high, medium, low, none$/ },
  { name: "file_ticket", args: { title: "t", description: "d", parent: "not a key", confirm: true }, said: /^parent must be a ticket's key/ },
  { name: "link", args: { key: "A11-1", other: "A11-2", kind: "parent", reason: "r", confirm: true }, said: /^kind must be one of blocks, related, duplicate$/ },
  { name: "unlink", args: { key: "A11-1", other: "A11-2", kind: "parent", reason: "r", confirm: true }, said: /^kind must be one of blocks, related, duplicate$/ },
  { name: "unlink", args: { key: "A11-1", other: "A11-2", kind: "blocks", confirm: true }, said: /^reason must be a non-empty string$/ },
  { name: "set_state", args: { key: "A11-1", state: "Done", confirm: true }, said: /^reason must be a non-empty string$/ },
], async ({ name, args: arguments_, said }) => {
  const answer = await call(name, arguments_);
  assert.equal(answer.isError, true);
  assert.match(answer.text, said);
  assert.deepEqual(answer.calls, []);
});

test("the board's refusal is answered unchanged", async () => {
  const answer = await call("set_state", { key: "A11-9", state: "Shipped", reason: "out", confirm: true });
  assert.deepEqual({ text: answer.text, isError: answer.isError },
    { text: "the decision was recorded in A11-9's Decisions under \"h\", but the tracker did not move A11-9 to Shipped: A11-9's team has no state named Shipped", isError: true });
});

test("HEY-138: file_ticket sends the repository it is given, and says which board filed a ticket for one that moved", async () => {
  const routes: Routes = { "POST /api/tracker/tickets": { key: "B-9", url: "https://tracker.example.invalid/B-9", board: "atomaut", movedTo: "hey-proxie/atomaut" } };
  const answer = await call("file_ticket", { title: "t", description: "d", repo: "agent-org", confirm: true }, routes);
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text: "filed B-9 on atomaut (agent-org moved to hey-proxie/atomaut): https://tracker.example.invalid/B-9", isError: undefined });
  assert.deepEqual(answer.calls, [{ method: "POST", path: "/api/tracker/tickets", body: { title: "t", description: "d", priority: "none", repo: "agent-org", confirm: true } }]);
});

test("set_state and unlink are marked destructive and the other writes are not; every write is open-world and needs confirm", () => {
  const tools = trackerTools({ board: fakeBoard({}) });
  assert.deepEqual(tools.map(({ name, annotations }) => [name, annotations?.destructiveHint, annotations?.openWorldHint]),
    [["file_ticket", false, true], ["comment", false, true], ["set_state", true, true], ["link", false, true], ["unlink", true, true]]);
  for (const tool of tools) assert.ok((tool.inputSchema as InputSchemaRequired).required.includes("confirm"), `${tool.name} requires confirm`);
  assert.deepEqual((tools.find(({ name }) => name === "unlink")?.inputSchema as InputSchemaRequired).required, ["key", "other", "kind", "reason", "confirm"]);
});

/** `use` called with the port of `routes` served on 127.0.0.1 with the key, closed once `use` settles. */
async function whileServed<T>(routes: Routes, use: ServedUse<T>): Promise<T> {
  await using served = await disposableBoard(routes);
  return await use(served.port);
}

/**
 * A fake board served with the key, closed when its scope ends.
 * @param routes the routes it answers from
 */
async function disposableBoard(routes: Routes) {
  const served = await serveFakeBoard(routes, KEY);
  return { port: served.port, [Symbol.asyncDispose]: () => served.close() };
}

test("A11-507: unlink goes MCP to HTTP to the board's route to the tracker: the removal is recorded in key's Decisions, and the blocker is gone", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-457", { team: "A11" }), fakeTicket("A11-425", { team: "A11" })]);
  await tracker.link("A11-425", "A11-457", "blocks");
  const dependencies = { source: tracker, now: () => NOW, codeHost: createFakeCodeHost(), repositories: async () => [] };
  const routes: Routes = { "POST /api/tracker/A11-425/unlink": async (body) => (await mcpRoutes(dependencies, { method: "POST", path: "/api/tracker/A11-425/unlink", body })) ?? [404, { error: "no route" }] };
  const arguments_ = { key: "A11-425", other: "A11-457", kind: "blocks", reason: "A11-425 was canceled", confirm: true };
  const [first, second] = await whileServed(routes, async (port) => {
    const tool = present(boardTools(boardClientOf(port, KEY)).find(({ name }) => name === "unlink"), "the unlink tool");
    return [await tool.call(arguments_), await tool.call(arguments_)];
  });
  assert.deepEqual(first, { text: "removed: A11-425 blocks A11-457; recorded the decision" });
  const blockers = await tracker.blockers(["A11-457"]);
  assert.deepEqual(blockers.get("A11-457"), []);
  assert.match(tracker.ticketOf("A11-425")?.description ?? "", /\* \*\*Decision:\*\* Unlinked: A11-425 blocks A11-457: A11-425 was canceled\n$/);
  assert.deepEqual(second, { text: "no relation: A11-425 blocks A11-457 was not in the tracker, so nothing was removed; recorded the decision" });
});

test("file_ticket goes MCP to HTTP to the board's route to the tracker: the ticket is filed in the parent's team with the ticket label", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-475", { team: "A11" })]);
  tracker.setFiling({ teams: ["A11"], labels: { A11: ["Ticket mode"] } });
  const dependencies = { source: tracker, now: () => NOW, codeHost: createFakeCodeHost(), repositories: async () => [] };
  const routes: Routes = { "POST /api/tracker/tickets": async (body) => (await mcpRoutes(dependencies, { method: "POST", path: "/api/tracker/tickets", body })) ?? [404, { error: "no route" }] };
  const answer = await whileServed(routes, async (port) => {
    const tool = boardTools(boardClientOf(port, KEY)).find(({ name }) => name === "file_ticket");
    assert.ok(tool);
    return tool.call({ title: "chore(mcp): file_ticket check", description: "Filed to check A11-476; cancel me.", priority: "low", parent: "A11-475", confirm: true });
  });
  assert.deepEqual(answer, { text: "filed FAKE-1 \"chore(mcp): file_ticket check\" in A11 with label Ticket mode: https://tracker.example.invalid/FAKE-1" });
  const filed = tracker.ticketOf("FAKE-1");
  assert.deepEqual([filed?.team, filed?.parent, filed?.labels?.map(({ name }) => name)], ["A11", "A11-475", ["Ticket mode"]]);
  assert.match(filed?.description ?? "", /\n## Decisions \(Fake Person, 2026-12-04\)\n\n\* \*\*Decision:\*\* filed this ticket through atomaut mcp\n$/);
});

test("HEY-555: link of an archived ticket says it was not linked and the decision was recorded", async () => {
  const answer = await call("link", { key: "A11-1", other: "A11-2", kind: "related", reason: "r", confirm: true }, { "POST /api/tracker/A11-1/link": { key: "A11-1", added: false, archived: true } });
  assert.deepEqual([answer.text, answer.isError], ["not linked: one of them is archived, so the tracker takes no relation; recorded the decision", undefined]);
});

/** What the board answers when it could not read the blockers again, and what each tool adds for it. */
const UNREAD = "; the board could not read A11-2's blockers again (Linear answered 500)";
const RETRY_AT = Date.parse("2026-12-29T16:05:00Z");

testEach("HEY-588: link and unlink add to their answer that the blockers could not be read again", [
  { name: "an unlink of a held run", tool: "unlink", answered: { removed: true }, unread: { error: "Linear answered 500", retryAt: RETRY_AT, isHeld: true },
    text: `removed: A11-1 blocks A11-2; recorded the decision${UNREAD}: it asks again at 16:05Z, and A11-2 does not start before that read` },
  { name: "an unlink that found no relation, of a run that waits on no blocker read", tool: "unlink", answered: { removed: false }, unread: { error: "Linear answered 500", retryAt: RETRY_AT, isHeld: false },
    text: `no relation: A11-1 blocks A11-2 was not in the tracker, so nothing was removed; recorded the decision${UNREAD}: it asks again at 16:05Z` },
  { name: "a link whose failure the board could not record", tool: "link", answered: { added: true }, unread: { error: "Linear answered 500" }, text: `A11-1 blocks A11-2; recorded the decision${UNREAD}` },
  { name: "a link the tracker already had", tool: "link", answered: { added: false }, unread: { error: "Linear answered 500", retryAt: RETRY_AT, isHeld: true },
    text: `already linked: A11-1 blocks A11-2; recorded the decision${UNREAD}: it asks again at 16:05Z, and A11-2 does not start before that read` },
] as const, async ({ tool, answered, unread, text }) => {
  const routes: Routes = { [`POST /api/tracker/A11-1/${tool}`]: { key: "A11-1", ...answered, blockersUnread: unread } };
  const answer = await call(tool, { key: "A11-1", other: "A11-2", kind: "blocks", reason: "r", confirm: true }, routes);
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text, isError: undefined });
});

test("HEY-674: file_ticket sends the findings, needs no description with them, and says which were taken", async () => {
  const routes: Routes = { "POST /api/tracker/tickets": { key: "A11-482", url: "u", team: "A11", label: "Ticket mode", title: "t", findings: ["found:A11-1:aa", "found:A11-2:bb"] } };
  const answer = await call("file_ticket", { title: "t", findings: ["found:A11-1:aa"], confirm: true }, routes);
  assert.equal(answer.text, "filed A11-482 \"t\" in A11 with label Ticket mode: u\ntaken from the queue (2): found:A11-1:aa, found:A11-2:bb");
  assert.deepEqual(answer.calls[0].body, { title: "t", priority: "none", findings: ["found:A11-1:aa"], confirm: true });
});

test("HEY-674: file_ticket says a ticket whose findings could not be marked is not finished", async () => {
  const routes: Routes = { "POST /api/tracker/tickets": { key: "A11-482", url: "u", team: "A11", label: "", title: "t", findings: ["a"], unmarked: "finish with filing_merge" } };
  const answer = await call("file_ticket", { title: "t", findings: ["a"], confirm: true }, routes);
  assert.equal(answer.text, "filed A11-482 \"t\" in A11: u\nNOT FINISHED: finish with filing_merge");
});

testEach("HEY-674: file_ticket asks the board nothing", [
  { name: "without confirm, saying how many findings it would take", args: { title: "t", findings: ["a", "b"] }, said: /filing "t" from 2 named findings and the others of each group needs confirm: true/ },
  { name: "with findings that are no list", args: { title: "t", findings: "all", confirm: true }, said: /^findings must be a list of 1 to 50 held filings' ids$/ },
  { name: "with no findings and no description", args: { title: "t", confirm: true }, said: /^description must be a non-empty string/ },
], async ({ args: arguments_, said }) => {
  const answer = await call("file_ticket", arguments_);
  assert.equal(answer.isError, true);
  assert.match(answer.text, said);
  assert.deepEqual(answer.calls, []);
});
