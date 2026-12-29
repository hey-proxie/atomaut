import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { holdDecisions, releaseDecisions } from "../decisions/decisions-lock.ts";
import { decisionsOf } from "../decisions/ticket-decisions.ts";
import type { OwnerAnswer } from "../repo-holds/owning-board.types.ts";
import { fileWith, trackerWriteRoute } from "./tracker-write-route.ts";
import type { AddedBody, ErrorBody, KeyBody, TeamBody, TrackerOver } from "./tracker-write-route.types.ts";

const NOW = new Date(2026, 11, 4, 12).getTime();
const HEADING = "## Decisions (the chairman, 2026-12-04)";

/** An unlink asked of `body` over a tracker that `over` changes, with what the route told the board: each `[blocker, waiter]` pair. */
async function unlinkedPairs(body: Record<string, unknown>, over: Parameters<typeof overTracker>[0] = () => ({})): Promise<[number, readonly (readonly [string, string])[]]> {
  const told: (readonly [string, string])[] = [];
  const { tracker } = overTracker(over);
  const answer = await trackerWriteRoute({ source: { ...tracker, ...over(tracker) } as TicketSource, now: () => NOW, unlinked: (blocker, waiter) => void told.push([blocker, waiter]) }, { method: "POST", path: "/api/tracker/A11-1/unlink", body });
  return [present(answer, "the answer to the tracker write")[0], told];
}

/** A fake tracker of team A11 holding A11-475 and A11-1, with the label `Ticket mode`, and the routes over it; `over` replaces operations of the source. */
function overTracker(over: TrackerOver = () => ({})) {
  const tracker = createFakeTracker([fakeTicket("A11-475", { team: "A11", title: "Epic" }), fakeTicket("A11-1", { team: "A11", description: "## Problem\n\nIt is red.\n" }), fakeTicket("A11-2", { team: "A11" })]);
  tracker.setFiling({ teams: ["A11"], labels: { A11: ["Ticket mode"] } });
  const dependencies = { source: { ...tracker, ...over(tracker) } as TicketSource, now: () => NOW };
  const post = async (path: string, body: Record<string, unknown>): Promise<[number, unknown]> => {
    const answer = await trackerWriteRoute(dependencies, { method: "POST", path, body });
    assert.ok(answer, `the route answers POST ${path}`);
    return answer;
  };
  return { tracker, post };
}

/**
 * The status a route answered with.
 * @param answer what the route answered
 */
const statusOf = async (answer: Promise<[number, unknown]>): Promise<number> => {
  const [status] = await answer;
  return status;
};

/**
 * The body a route answered with, as `T`.
 * @param answer what the route answered
 */
const bodyOf = async <T>(answer: Promise<[number, unknown]>): Promise<T> => {
  const [, body] = await answer;
  return body as T;
};

const FILE = { title: "chore(mcp): file_ticket check", description: "Filed to check A11-476; cancel me.", priority: "low", parent: "A11-475", who: "the chairman", confirm: true };

test("a filed ticket is in its parent's team, carries the ticket label, and holds its Decisions entry from creation", async () => {
  const { post, tracker } = overTracker();
  const [status, answer] = await post("/api/tracker/tickets", FILE);
  assert.equal(status, 200);
  assert.deepEqual(answer, { key: "FAKE-1", url: "https://tracker.example.invalid/FAKE-1", team: "A11", label: "Ticket mode", title: FILE.title, heading: HEADING });
  const filed = tracker.ticketOf("FAKE-1");
  assert.deepEqual([filed?.team, filed?.parent, filed?.priority, filed?.labels], ["A11", "A11-475", 4, [{ name: "Ticket mode", group: null }]]);
  assert.equal(filed?.description, `Filed to check A11-476; cancel me.\n\n${HEADING}\n\n* **Decision:** filed this ticket through atomaut mcp\n`);
  assert.equal(decisionsOf(filed?.description ?? ""), `${HEADING}\n\n* **Decision:** filed this ticket through atomaut mcp`);
});

test("a ticket with no parent goes to tickets.pick's team, else the workspace's only team, and with neither is refused, filing nothing", async () => {
  const { post, tracker } = overTracker();
  const noParent = withoutKeys(FILE, "parent");
  const { team } = await bodyOf<TeamBody>(post("/api/tracker/tickets", noParent));
  assert.equal(team, "A11", "the workspace's only team");
  tracker.setFiling({ teams: ["A11", "OPS"], labels: { A11: ["Ticket mode"], OPS: ["Ticket mode"] } });
  const [status, refusal] = await post("/api/tracker/tickets", noParent);
  assert.equal(status, 502);
  assert.match((refusal as ErrorBody).error, /^the tracker did not file the ticket: .*set tickets\.pick\.team$/);
  assert.equal(tracker.ticketOf("FAKE-2"), undefined, "nothing was filed");
  tracker.setFiling({ pickTeam: "OPS" });
  const { team: pickedTeam } = await bodyOf<TeamBody>(post("/api/tracker/tickets", noParent));
  assert.equal(pickedTeam, "OPS", "tickets.pick's team");
});

testEach("a missing ticket label files nothing, and the refusal names the setting", [
  { name: "the setting is unset", filing: { ticketLabel: null }, said: /tickets\.providers\.tracker\.ticketLabel is not set/ },
  { name: "the team has no label of that name", filing: { labels: { A11: ["Bug"] } }, said: /team A11 has no label named Ticket mode \(tickets\.providers\.tracker\.ticketLabel\)/ },
], async ({ filing, said }) => {
  const { post, tracker } = overTracker();
  tracker.setFiling(filing);
  const [status, refusal] = await post("/api/tracker/tickets", FILE);
  assert.equal(status, 502);
  assert.match((refusal as ErrorBody).error, said);
  assert.equal(tracker.ticketOf("FAKE-1"), undefined);
});

testEach("a request to file is refused before anything is written", [
  { name: "without confirm: true", body: { ...FILE, confirm: undefined }, status: 400, said: /^refused: filing a ticket needs confirm: true/ },
  { name: "with a title of two lines", body: { ...FILE, title: "one\ntwo" }, status: 400, said: /^title must be one line of at most 200 characters$/ },
  { name: "with a title over 200 characters", body: { ...FILE, title: "x".repeat(201) }, status: 400, said: /^title must be one line/ },
  { name: "with a description over 50 000 characters", body: { ...FILE, description: "x".repeat(50_001) }, status: 400, said: /^description must be text of at most 50000 characters$/ },
  { name: "with a priority the contract does not name", body: { ...FILE, priority: "p1" }, status: 400, said: /^priority must be one of urgent, high, medium, low, none$/ },
  { name: "with a parent the tracker has none of", body: { ...FILE, parent: "A11-404" }, status: 404, said: /^the tracker has no ticket A11-404: nothing was filed$/ },
], async ({ body, status, said }) => {
  const { post, tracker } = overTracker();
  const [answered, refusal] = await post("/api/tracker/tickets", body);
  assert.equal(answered, status);
  assert.match((refusal as ErrorBody).error, said);
  assert.equal(tracker.ticketOf("FAKE-1"), undefined);
});

test("a tracker without a write is refused with a sentence that names what it lacks", async () => {
  const { post } = overTracker(() => ({ createTicket: undefined, comment: undefined, setState: undefined, link: undefined }));
  const { error: unwritable } = await bodyOf<ErrorBody>(post("/api/tracker/tickets", FILE));
  assert.match(unwritable, /cannot file tickets \(its plugin does not implement createTicket, tracker contract 1\.10\)/);
  assert.equal(await statusOf(post("/api/tracker/A11-1/comment", { body: "hi", confirm: true })), 400);
  assert.equal(await statusOf(post("/api/tracker/A11-1/state", { state: "Done", reason: "r", confirm: true })), 400);
  assert.equal(await statusOf(post("/api/tracker/A11-1/link", { other: "A11-2", kind: "related", reason: "r", confirm: true })), 400);
});

test("comment posts one comment and writes no Decisions entry; it needs confirm and a ticket the tracker has", async () => {
  const { post, tracker } = overTracker();
  assert.deepEqual(await post("/api/tracker/A11-1/comment", { body: "Checked: still red.", confirm: true }), [200, { key: "A11-1" }]);
  assert.deepEqual(tracker.comments, [{ key: "A11-1", text: "Checked: still red." }]);
  assert.equal(tracker.ticketOf("A11-1")?.description, "## Problem\n\nIt is red.\n");
  assert.equal(await statusOf(post("/api/tracker/A11-1/comment", { body: "again" })), 400);
  assert.deepEqual(await post("/api/tracker/A11-404/comment", { body: "x", confirm: true }), [404, { error: "the tracker has no ticket A11-404: nothing was posted" }]);
  assert.equal(tracker.comments.length, 1);
});

test("HEY-272: a comment posted by hand is told, so the board posts on that ticket again; a refused one is not", async () => {
  const told: string[] = [];
  const route = (over: Partial<TicketSource>, key = "A11-1") => {
    const { tracker } = overTracker();
    return trackerWriteRoute({ source: { ...tracker, ...over } as TicketSource, now: () => NOW, commented: (each) => void told.push(each) }, { method: "POST", path: `/api/tracker/${key}/comment`, body: { body: "restored", confirm: true } });
  };
  await route({ comment: async () => { throw new Error("Entity not found"); } });
  assert.deepEqual(told, []);
  await route({});
  await route({ read: async () => fakeTicket("A11-1"), comment: async () => {} }, "a11-1");
  assert.deepEqual(told, ["A11-1", "A11-1"]);
});

test("set_state records the decision before it moves the ticket", async () => {
  const order: string[] = [];
  const { post, tracker } = overTracker((fake) => ({
    updateTicketText: async (key, text) => { order.push("decision"); await fake.updateTicketText(key, text); },
    setState: async (key, state) => { order.push("move"); return fake.setState(key, state); },
  }));
  const [status, answer] = await post("/api/tracker/A11-1/state", { state: "Canceled", reason: "superseded by A11-482", who: "the chairman", confirm: true });
  assert.equal(status, 200);
  assert.deepEqual(answer, { key: "A11-1", heading: HEADING, from: "Todo", to: "Canceled" });
  assert.deepEqual(order, ["decision", "move"]);
  assert.match(tracker.ticketOf("A11-1")?.description ?? "", /\* \*\*Decision:\*\* Moved to Canceled: superseded by A11-482\n$/);
  assert.equal(tracker.ticketOf("A11-1")?.status, "Canceled");
});

test("set_state moves nothing when the decision cannot be written", async () => {
  const moves: string[] = [];
  const { post, tracker } = overTracker(() => ({ updateTicketText: async () => { throw new Error("Linear answered 500"); }, setState: async (_key, state) => { moves.push(state); return { from: "Todo", to: state }; } }));
  const [status, refusal] = await post("/api/tracker/A11-1/state", { state: "Done", reason: "shipped", confirm: true });
  assert.equal(status, 502);
  assert.equal((refusal as ErrorBody).error, "A11-1's Decisions could not be written (Linear answered 500): nothing was recorded");
  assert.deepEqual(moves, []);
  assert.equal(tracker.ticketOf("A11-1")?.status, "Todo");
});

test("set_state waits on another Decisions write of the ticket, and a ticket the tracker has none of is a 404", async () => {
  const { post, tracker } = overTracker();
  assert.ok(holdDecisions("A11-1"));
  const [status] = await postStateReleasingHold(post, "A11-1");
  assert.equal(status, 409);
  assert.equal(tracker.ticketOf("A11-1")?.status, "Todo");
  assert.equal(await statusOf(post("/api/tracker/A11-404/state", { state: "Done", reason: "shipped", confirm: true })), 404);
});

async function postStateReleasingHold(post: ReturnType<typeof overTracker>["post"], key: string) {
  try {
    return await post(`/api/tracker/${key}/state`, { state: "Done", reason: "shipped", confirm: true });
  } finally {
    releaseDecisions(key);
  }
}

test("set_state to a state the team lacks says the decision was recorded and the move refused, with the team's states", async () => {
  const { post, tracker } = overTracker();
  const [status, refusal] = await post("/api/tracker/A11-1/state", { state: "Shipped", reason: "it is out", confirm: true });
  assert.equal(status, 502);
  assert.equal((refusal as ErrorBody).error,
    `the decision was recorded in A11-1's Decisions under "## Decisions (Fake Person, 2026-12-04)", but the tracker did not move A11-1 to Shipped: A11-1's team has no state named Shipped: its states are Backlog, Todo, In Progress, Done, Canceled, Duplicate`);
  assert.equal(tracker.ticketOf("A11-1")?.status, "Todo");
});

test("link records the relation and the reason in the key's Decisions, writes a relation once, and runs both ways", async () => {
  const { post, tracker } = overTracker();
  const body = { other: "A11-2", kind: "blocks", reason: "A11-2 needs the route", who: "the chairman", confirm: true };
  assert.deepEqual(await post("/api/tracker/A11-1/link", body), [200, { key: "A11-1", heading: HEADING, other: "A11-2", kind: "blocks", added: true }]);
  assert.match(tracker.ticketOf("A11-1")?.description ?? "", /\* \*\*Decision:\*\* Linked: A11-1 blocks A11-2: A11-2 needs the route\n$/);
  const blockers = await tracker.blockers(["A11-2"]);
  assert.deepEqual(blockers.get("A11-2")?.map(({ key }) => key), ["A11-1"], "read back as A11-2's blocker");
  const { added: addedAgain } = await bodyOf<AddedBody>(post("/api/tracker/A11-1/link", { ...body, reason: "again" }));
  assert.equal(addedAgain, false, "the same relation is not written twice");
  const { added: addedOtherWay } = await bodyOf<AddedBody>(post("/api/tracker/A11-2/link", { ...body, other: "A11-1", kind: "duplicate" }));
  assert.equal(addedOtherWay, true, "the other way round is its own relation");
  assert.deepEqual(tracker.relations, [{ key: "A11-1", other: "A11-2", kind: "blocks" }, { key: "A11-2", other: "A11-1", kind: "duplicate" }]);
  assert.match(tracker.ticketOf("A11-2")?.description ?? "", /A11-2 is a duplicate of A11-1: A11-2 needs the route\n$/);
});

test("HEY-365: a blocks or related link is recorded with the board's mark on one line, and a duplicate without it", async () => {
  const { post, tracker } = overTracker();
  const link = (kind: string) => post("/api/tracker/A11-1/link", { other: "A11-2", kind, reason: "it needs\nthe route\r\n\r\n  first", confirm: true });
  const last = () => (tracker.ticketOf("A11-1")?.description ?? "").trimEnd().split("\n").at(-1);
  await link("blocks");
  assert.equal(last(), "* **Decision:** Linked: A11-1 blocks A11-2: it needs the route first");
  const blockers = await tracker.blockers(["A11-2"]);
  assert.deepEqual(blockers.get("A11-2")?.map(({ key }) => key), ["A11-1"], "the blocked ticket still waits");
  await link("related");
  assert.equal(last(), "* **Decision:** Linked: A11-1 is related to A11-2: it needs the route first");
  await link("duplicate");
  assert.ok(tracker.ticketOf("A11-1")?.description.includes("* **Decision:** A11-1 is a duplicate of A11-2: it needs"));
});

test("HEY-365: the removal of a blocks link is recorded with the board's mark on one line, and of a duplicate without it", async () => {
  const { post, tracker } = overTracker();
  const last = () => (tracker.ticketOf("A11-1")?.description ?? "").trimEnd().split("\n").at(-1);
  const unlink = (kind: string) => post("/api/tracker/A11-1/unlink", { other: "A11-2", kind, reason: "no longer\nneeded", confirm: true });
  await unlink("blocks");
  assert.equal(last(), "* **Decision:** Unlinked: A11-1 blocks A11-2: no longer needed");
  await unlink("duplicate");
  assert.ok(tracker.ticketOf("A11-1")?.description.includes("* **Decision:** Removed the relation: A11-1 is a duplicate of A11-2: no longer"));
});

testEach("link is refused before anything is recorded", [
  { name: "for another ticket the tracker has none of", body: { other: "A11-404", kind: "related" }, status: 404 },
  { name: "for a kind that is not blocks, related or duplicate", body: { other: "A11-2", kind: "parent" }, status: 400 },
  { name: "for the ticket itself", body: { other: "a11-1", kind: "related" }, status: 400 },
  { name: "without a reason", body: { other: "A11-2", kind: "related", reason: " " }, status: 400 },
  { name: "without confirm: true", body: { other: "A11-2", kind: "related", confirm: false }, status: 400 },
], async ({ body, status }) => {
  const { post, tracker } = overTracker();
  assert.equal(await statusOf(post("/api/tracker/A11-1/link", { reason: "why", confirm: true, ...body })), status);
  assert.equal(tracker.ticketOf("A11-1")?.description, "## Problem\n\nIt is red.\n", "no decision was recorded");
  assert.deepEqual(tracker.relations, []);
});

const UNLINK = { other: "A11-2", kind: "blocks", reason: "A11-2 no longer waits on it", who: "the chairman", confirm: true };

test("A11-507: unlink records the removal in the key's Decisions BEFORE the tracker removes the relation, and the relation is no longer read back", async () => {
  const seen: string[] = [];
  const { post, tracker } = overTracker((fake) => ({
    unlink: async (key, other, kind) => { seen.push(fake.ticketOf(key)?.description ?? ""); return fake.unlink(key, other, kind); },
  }));
  await tracker.link("A11-1", "A11-2", "blocks");
  assert.deepEqual(await post("/api/tracker/A11-1/unlink", UNLINK), [200, { key: "A11-1", heading: HEADING, other: "A11-2", kind: "blocks", removed: true }]);
  assert.equal(seen.length, 1, "the tracker was asked once");
  assert.match(seen[0], /\* \*\*Decision:\*\* Unlinked: A11-1 blocks A11-2: A11-2 no longer waits on it\n$/, "the decision was already in the description when the tracker was asked");
  assert.deepEqual(tracker.relations, []);
  const blockers = await tracker.blockers(["A11-2"]);
  assert.deepEqual(blockers.get("A11-2"), [], "A11-1 no longer blocks A11-2");
});

test("A11-507: unlink of a relation the tracker does not have answers removed: false, with the decision still recorded", async () => {
  const { post, tracker } = overTracker();
  const [status, answer] = await post("/api/tracker/A11-1/unlink", { ...UNLINK, kind: "related" });
  assert.equal(status, 200);
  assert.deepEqual(answer, { key: "A11-1", heading: HEADING, other: "A11-2", kind: "related", removed: false });
  assert.match(tracker.ticketOf("A11-1")?.description ?? "", /Unlinked: A11-1 is related to A11-2: A11-2 no longer waits on it\n$/);
});

test("HEY-248: removing a blocks relation tells the board which ticket no longer blocks which, also when the tracker had no such relation", async () => {
  assert.deepEqual(await unlinkedPairs(UNLINK), [200, [["A11-1", "A11-2"]]]);
  const [status, told] = await unlinkedPairs(UNLINK, () => ({ unlink: async () => ({ removed: false }) }));
  assert.deepEqual([status, told], [200, [["A11-1", "A11-2"]]], "the tracker may have refused the board's own relation, and the person's intent is the same");
});

test("HEY-248: a related or duplicate relation, a refused unlink and a refusal before any write tell the board nothing", async () => {
  assert.deepEqual(await unlinkedPairs({ ...UNLINK, kind: "related" }), [200, []]);
  assert.deepEqual(await unlinkedPairs({ ...UNLINK, kind: "duplicate" }), [200, []]);
  assert.deepEqual(await unlinkedPairs(UNLINK, () => ({ unlink: async () => { throw new Error("Linear answered 500"); } })), [502, []]);
  assert.deepEqual(await unlinkedPairs({ ...UNLINK, confirm: undefined }), [400, []]);
});

testEach("A11-507: unlink is refused before anything is recorded or removed", [
  { name: "without confirm: true", body: { confirm: undefined }, status: 400, said: /^refused: removing a relation of A11-1 needs confirm: true/ },
  { name: "with an other that is no key", body: { other: "A11 2" }, status: 400, said: /^other must be a ticket's key/ },
  { name: "with a kind that is not blocks, related or duplicate", body: { kind: "parent" }, status: 400, said: /^kind must be one of blocks, related, duplicate$/ },
  { name: "without a reason", body: { reason: " " }, status: 400, said: /^reason must say why/ },
  { name: "with a who of two lines", body: { who: "a\nb" }, status: 400, said: /^who is one line/ },
  { name: "for the ticket itself", body: { other: "a11-1" }, status: 400, said: /^a ticket is not linked to itself: A11-1$/ },
  { name: "for another ticket the tracker has none of", body: { other: "A11-404" }, status: 404, said: /^the tracker has no ticket A11-404: nothing was recorded or removed$/ },
], async ({ body, status, said }) => {
  const { post, tracker } = overTracker();
  await tracker.link("A11-1", "A11-2", "blocks");
  const reads = tracker.calls.length;
  const [answered, refusal] = await post("/api/tracker/A11-1/unlink", { ...UNLINK, ...body });
  assert.equal(answered, status);
  assert.match((refusal as ErrorBody).error, said);
  assert.equal(tracker.ticketOf("A11-1")?.description, "## Problem\n\nIt is red.\n", "no decision was recorded");
  assert.deepEqual(tracker.relations, [{ key: "A11-1", other: "A11-2", kind: "blocks" }], "nothing was removed");
  if (status === 400) assert.deepEqual(tracker.calls.slice(reads), [], "nothing was read");
});

test("A11-507: a tracker without unlink is refused with a sentence, recording and removing nothing", async () => {
  const { post, tracker } = overTracker(() => ({ unlink: undefined }));
  assert.deepEqual(await post("/api/tracker/A11-1/unlink", UNLINK), [400, { error: "this instance's tracker cannot remove a relation: nothing was recorded or removed on A11-1" }]);
  assert.equal(tracker.ticketOf("A11-1")?.description, "## Problem\n\nIt is red.\n");
});

test("A11-507: a tracker that refuses after the decision was written answers 502 naming the heading", async () => {
  const { post, tracker } = overTracker(() => ({ unlink: async () => { throw new Error("Linear answered 500\nmore"); } }));
  assert.deepEqual(await post("/api/tracker/A11-1/unlink", UNLINK),
    [502, { error: `the decision was recorded in A11-1's Decisions under "${HEADING}", but the tracker did not remove the relation: A11-1 blocks A11-2: Linear answered 500` }]);
  assert.match(tracker.ticketOf("A11-1")?.description ?? "", /Unlinked: A11-1 blocks A11-2/);
});

test("the route answers only its own paths", async () => {
  const { tracker } = overTracker();
  const dependencies = { source: tracker, now: () => NOW };
  assert.equal(await trackerWriteRoute(dependencies, { method: "GET", path: "/api/tracker/tickets", body: {} }), undefined);
  assert.equal(await trackerWriteRoute(dependencies, { method: "POST", path: "/api/tracker/A11-1/delete", body: { confirm: true } }), undefined);
  assert.equal(await trackerWriteRoute(dependencies, { method: "POST", path: "/api/queue/A11-1/decision", body: {} }), undefined);
  assert.equal(await trackerWriteRoute(dependencies, { method: "GET", path: "/api/tracker/A11-1/unlink", body: {} }), undefined, "unlink is a POST");
  assert.equal(await trackerWriteRoute(dependencies, { method: "GET", path: "/api/tracker/A11-1/text", body: {} }), undefined, "the text is the read route's");
});

test("A11-554: fileWith is the write file_ticket makes: the label, the Decisions entry under the filer it is given, the filed report, and a limit refusal reported", async () => {
  const { tracker } = overTracker();
  const noted: string[] = [];
  const dependencies = { source: tracker as TicketSource, now: () => NOW, noteFiled: () => { noted.push("filed"); return null; }, noteRefused: (message: string) => { noted.push(message); return null; } };
  const [status, answer] = await fileWith(dependencies, { title: "stalled: A11-9", description: "Why.", priority: "none", parent: null, who: "the board", decision: "filed by the board from detector stalled" });
  assert.equal(status, 200);
  assert.deepEqual(answer, { key: "FAKE-1", url: "https://tracker.example.invalid/FAKE-1", team: "A11", label: "Ticket mode", title: "stalled: A11-9", heading: "## Decisions (the board, 2026-12-04)" });
  assert.equal(tracker.ticketOf("FAKE-1")?.description, "Why.\n\n## Decisions (the board, 2026-12-04)\n\n* **Decision:** filed by the board from detector stalled\n");
  assert.deepEqual(noted, ["filed"]);
  const refusing = { ...dependencies, source: { ...tracker, createTicket: async () => { throw new Error("usage limit exceeded"); } } as TicketSource };
  const [refused, refusal] = await fileWith(refusing, { title: "t", description: "d", priority: "none", parent: null, who: "the board", decision: "x" });
  assert.equal(refused, 502);
  assert.equal((refusal as ErrorBody).error, "the tracker did not file the ticket: usage limit exceeded");
  assert.deepEqual(noted, ["filed", "usage limit exceeded"]);
});

const MOVED_TO = "hey-proxie/atomaut";

/** The routes over a board that holds the clone agent-org because it moved, whose owning board answers `answer`; `sent` records what it was asked to file. */
function overMovedRepository(answer: OwnerAnswer) {
  const tracker = createFakeTracker([fakeTicket("A11-475", { team: "A11" })]);
  tracker.setFiling({ teams: ["A11"], labels: { A11: ["Ticket mode"] } });
  const sent: unknown[] = [];
  const dependencies = { source: tracker, now: () => NOW, movedRepo: (repository: string) => (repository === "agent-org" ? { movedTo: MOVED_TO } : undefined),
    fileElsewhere: async (movedTo: string, filing: unknown) => { sent.push({ movedTo, filing }); return answer; } };
  return { tracker, sent, post: (body: Record<string, unknown>) => trackerWriteRoute(dependencies, { method: "POST", path: "/api/tracker/tickets", body }) };
}

const MOVED_FILE = { title: " t ", description: "d", priority: "low", repo: "agent-org", who: "the chairman", confirm: true };

test("HEY-138: a ticket for a moved repository is filed on the board that owns it, and not here", async () => {
  const { post, sent, tracker } = overMovedRepository({ filed: { key: "B-9", url: "u", board: "atomaut" } });
  assert.deepEqual(await post(MOVED_FILE), [200, { key: "B-9", url: "u", board: "atomaut", movedTo: MOVED_TO }]);
  assert.deepEqual(sent, [{ movedTo: MOVED_TO, filing: { title: "t", description: "d", priority: "low", who: "the chairman" } }]);
  assert.equal(tracker.ticketOf("FAKE-1"), undefined);
});

testEach("a ticket for a moved repository that no board takes is refused with where it went, and is not filed here", [
  { name: "no connection owns it", answer: { refused: "no connection", unowned: true }, body: MOVED_FILE, status: 409,
    said: /^agent-org moved to hey-proxie\/atomaut: this board does not file its tickets; file it on the board that owns hey-proxie\/atomaut, or add "hey-proxie\/atomaut" to the repos/ },
  { name: "the owning board refuses", answer: { refused: "atomaut did not file it: no label", unowned: false }, body: MOVED_FILE, status: 502, said: /this board does not file its tickets, and atomaut did not file it: no label$/ },
  { name: "it names a parent of this board", answer: { refused: "unused", unowned: false }, body: { ...MOVED_FILE, parent: "A11-475" }, status: 409, said: /A11-475 is a ticket of this board's tracker: file it without a parent$/ },
  { name: "repo is a path", answer: { refused: "unused", unowned: false }, body: { ...MOVED_FILE, repo: "a11ign/agent-org" }, status: 400, said: /^repo must be a clone key, such as agent-org$/ },
], async ({ answer, body, status, said }) => {
  const { post, tracker } = overMovedRepository(answer as OwnerAnswer);
  const [answered, refusal] = (await post(body)) ?? [0, {}];
  assert.equal(answered, status);
  assert.match((refusal as ErrorBody).error, said);
  assert.equal(tracker.ticketOf("FAKE-1"), undefined);
});

test("HEY-138: a ticket naming a repository that has not moved is filed here", async () => {
  const { post, sent, tracker } = overMovedRepository({ refused: "unused", unowned: false });
  const filedHere = await post({ ...MOVED_FILE, repo: "plugin" });
  assert.equal(filedHere?.[0], 200);
  assert.equal(tracker.ticketOf("FAKE-1")?.title, "t");
  assert.deepEqual(sent, []);
});

const COVERED = { title: "the board drops a note", description: "d", who: "the board", confirm: true };

test("HEY-218: unlessCovered with an open ticket that names the title files nothing and answers that ticket", async () => {
  const { post, tracker } = overTracker();
  assert.equal(await statusOf(post("/api/tracker/tickets", COVERED)), 200);
  assert.deepEqual(await post("/api/tracker/tickets", { ...COVERED, unlessCovered: true }), [200, { key: "FAKE-1", covered: true }]);
  assert.equal(tracker.ticketOf("FAKE-2"), undefined, "no second ticket");
});

test("HEY-218: unlessCovered with no ticket that names the title files it as before", async () => {
  const { post, tracker } = overTracker();
  const [status, answer] = await post("/api/tracker/tickets", { ...COVERED, unlessCovered: true });
  assert.equal(status, 200);
  assert.equal((answer as KeyBody).key, "FAKE-1");
  assert.equal(tracker.ticketOf("FAKE-1")?.title, COVERED.title);
});

test("HEY-218: a body without unlessCovered files even when a ticket names the title", async () => {
  const { post, tracker } = overTracker();
  await post("/api/tracker/tickets", COVERED);
  assert.equal(await statusOf(post("/api/tracker/tickets", COVERED)), 200);
  assert.equal(tracker.ticketOf("FAKE-2")?.title, COVERED.title);
});

test("HEY-218: a search that throws answers 503 and files nothing", async () => {
  const { post, tracker } = overTracker(() => ({ search: async () => { throw new Error("tracker down"); } }));
  const [status, refusal] = await post("/api/tracker/tickets", { ...COVERED, unlessCovered: true });
  assert.equal(status, 503);
  assert.match((refusal as ErrorBody).error, /^the tracker could not be searched for the title, so nothing was filed/);
  assert.equal(tracker.ticketOf("FAKE-1"), undefined);
});

test("HEY-218: a tracker with no search answers 400 and files nothing", async () => {
  const { post, tracker } = overTracker(() => ({ search: undefined }));
  const [status, refusal] = await post("/api/tracker/tickets", { ...COVERED, unlessCovered: true });
  assert.equal(status, 400);
  assert.equal((refusal as ErrorBody).error, "this instance's tracker cannot search, so a filing that asks unlessCovered is not filed");
  assert.equal(tracker.ticketOf("FAKE-1"), undefined);
});

test("HEY-218: unlessCovered that is not true or false is a 400", async () => {
  const { post } = overTracker();
  const [status, refusal] = await post("/api/tracker/tickets", { ...COVERED, unlessCovered: "yes" });
  assert.equal(status, 400);
  assert.equal((refusal as ErrorBody).error, "unlessCovered must be true or false");
});

test("HEY-218: a person's filing for a moved repository is not searched for, and a covered answer of the owning board is passed on", async () => {
  const { post, sent } = overMovedRepository({ covered: { key: "B-3", board: "atomaut" } });
  assert.deepEqual(await post(MOVED_FILE), [200, { key: "B-3", board: "atomaut", movedTo: MOVED_TO, covered: true }]);
  assert.equal(JSON.stringify(sent).includes("unlessCovered"), false);
});

const ALIKE = { title: "held note drops at board restart", description: "What X-2 saw.\n\nFound by X-2's worker outside its ticket's Region.\n", who: "X-2's worker", unlessCovered: true, foundBy: ["X-2"], confirm: true };

/** The routes over a tracker that already has one open ticket, whose title is like {@link ALIKE}'s and does not contain it. `over` changes the tracker. */
async function overAlikeTicket(over: TrackerOver = () => ({})) {
  const routes = overTracker(over);
  await routes.post("/api/tracker/tickets", { title: "board restart drops the held note", description: "d", confirm: true });
  return routes;
}

test("HEY-420: a filing that says who found it is covered by a ticket whose title is alike, and is kept there as one comment", async () => {
  const { post, tracker } = await overAlikeTicket();
  assert.deepEqual(await post("/api/tracker/tickets", ALIKE), [200, { key: "FAKE-1", covered: true }]);
  assert.deepEqual(await post("/api/tracker/tickets", ALIKE), [200, { key: "FAKE-1", covered: true }]);
  assert.equal(tracker.ticketOf("FAKE-2"), undefined);
  assert.deepEqual(tracker.comments.map(({ key }) => key), ["FAKE-1"]);
  assert.ok(tracker.comments[0].text.startsWith(`**${ALIKE.title}**\n\nWhat X-2 saw.`));
});

testEach("HEY-420: an alike ticket that cannot be commented on answers 502 and files nothing", [
  { name: "the comment cannot be posted", over: { comment: async () => { throw new Error("tracker down"); } } },
  { name: "the comments cannot be read", over: { readComments: async () => { throw new Error("tracker down"); } } },
], async ({ over }) => {
  const { post, tracker } = await overAlikeTicket(() => over);
  const [status, refusal] = await post("/api/tracker/tickets", ALIKE);
  assert.equal(status, 502);
  assert.equal((refusal as ErrorBody).error, "FAKE-1 has a title like this one and could not be commented on, so nothing was filed: tracker down");
  assert.equal(tracker.ticketOf("FAKE-2"), undefined);
});

testEach("HEY-420: an alike ticket does not cover a filing that cannot be kept on it", [
  { name: "it does not say who found it", over: {}, body: { ...ALIKE, foundBy: undefined } },
  { name: "the tracker takes no comments", over: { comment: undefined }, body: ALIKE },
  { name: "the tracker cannot read comments", over: { readComments: undefined }, body: ALIKE },
], async ({ over, body }) => {
  const { post, tracker } = await overAlikeTicket(() => over);
  assert.equal(await statusOf(post("/api/tracker/tickets", body)), 200);
  assert.equal(tracker.ticketOf("FAKE-2")?.title, ALIKE.title);
});

testEach("HEY-420: foundBy that is not a list of ticket keys is a 400", [
  { name: "a text", foundBy: "X-2" },
  { name: "a list holding a sentence", foundBy: ["X-2", "not a key"] },
  { name: "a list holding a number", foundBy: [2] },
], async ({ foundBy }) => {
  const { post, tracker } = overTracker();
  const [status, refusal] = await post("/api/tracker/tickets", { ...ALIKE, foundBy });
  assert.equal(status, 400);
  assert.match((refusal as ErrorBody).error, /^foundBy must be a list of tickets' keys/);
  assert.equal(tracker.ticketOf("FAKE-1"), undefined);
});

const archivedRefusal = async (): Promise<never> => { throw Object.assign(new Error("Linear answered 200: issue archived"), { ticketArchived: true }); };
test("HEY-555: a link of an archived ticket is recorded in the Decisions and answers that it was not made", async () => {
  const { post, tracker } = overTracker(() => ({ link: archivedRefusal }));
  const answer = await post("/api/tracker/A11-1/link", { other: "A11-2", kind: "related", reason: "r", who: "the chairman", confirm: true });
  assert.deepEqual(answer, [200, { key: "A11-1", heading: HEADING, other: "A11-2", kind: "related", added: false, archived: true }]);
  assert.match(tracker.ticketOf("A11-1")?.description ?? "", /A11-1 is related to A11-2: r\n$/);
  const [status] = await overTracker(() => ({ link: async () => { throw new Error("Access denied"); } })).post("/api/tracker/A11-1/link", { other: "A11-2", kind: "related", reason: "r", who: "the chairman", confirm: true }); assert.equal(status, 502);
});

test("HEY-555: a comment on an archived ticket is a 409 that says so", async () => {
  assert.deepEqual(await overTracker(() => ({ comment: archivedRefusal })).post("/api/tracker/A11-1/comment", { body: "x", confirm: true }), [409, { error: "A11-1 is archived and takes no comment: nothing was posted" }]);
});
