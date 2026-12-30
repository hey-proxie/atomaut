import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../src/lib/present.ts";
import type { ServiceCall } from "../../../src/plugins/manifest/dependencies.types.ts";
import { defaultCatalog, pluginNamed } from "../../../src/plugins/registry.ts";
import { createCallLedger } from "../../../src/ticket-mode/outside-calls/call-outcomes.ts";
import { createOutsideClient } from "../../../src/ticket-mode/outside-calls/outside-client.ts";
import { ticketLabelOf } from "../index.ts";
import { LINEAR_API, linearSource, searchQuery } from "../linear.ts";
import { label } from "./fake-labels.test.support.ts";
import { isAlreadyLinked, LINEAR_PRIORITIES, unlinkIssues } from "./tracker-writes.ts";
import type { CreatedIssueInput, IdentifiedRequest, IssueParentInput, IssueRef, QueryBody, QueryText, SourceWrite, TicketArchivedError } from "./tracker-writes.types.ts";

/**
 * Resolves to the error a promise rejects with, or to null when it resolves.
 * @param promise the promise to settle
 */
const rejectionOf = async (promise: Promise<unknown>): Promise<Error | null> => {
  try {
    await promise;
    return null;
  } catch (error) {
    return error as Error;
  }
};

/** What a link says, and whether it is marked as of an archived ticket, when Linear refuses its create with `messages`. */
async function refusedFor(...messages: string[]) {
  const { fetch } = linear([RELATED([]), OTHER, { errors: messages.map((message) => ({ message })) }]);
  const error = await rejectionOf(linearSource({ key: "k", fetch }).link("A11-1", "A11-2", "related"));
  return { message: error?.message, marked: (error as TicketArchivedError | null)?.ticketArchived === true };
}

/** A Linear that answers each GraphQL request with the next of `pages`, recording each request's query and variables. */
function linear(pages: unknown[]) {
  const sent: QueryBody[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    assert.equal(url, LINEAR_API);
    sent.push(JSON.parse(String(init.body)));
    return Response.json(pages.shift() ?? { errors: [{ message: "no page left" }] }, { status: 200 });
  }) as typeof globalThis.fetch;
  return { fetch, sent };
}

const TEAM = { id: "team-a11", key: "A11" };
const CREATED = { data: { issueCreate: { success: true, issue: { identifier: "A11-482", url: "https://linear.app/a11ign/issue/A11-482" } } } };
const LABELS = (nodes: unknown[]) => ({ data: { issueLabels: { nodes } } });
const NEW = { title: "chore(mcp): file_ticket check", description: "Cancel me.", priority: "low", parent: "A11-475" } as const;

test("createTicket files under the parent's team, with the ticket label as the team has it, every value a variable", async () => {
  const { fetch, sent } = linear([
    { data: { issues: { nodes: [{ id: "uuid-475", team: TEAM }] } } },
    LABELS([label("label-workspace", "Ticket mode"), label("label-team", "Ticket mode", { team: "team-a11" })]),
    CREATED,
  ]);
  const filed = await linearSource({ key: "k", fetch, ticketLabel: "Ticket mode" }).createTicket(NEW);
  assert.deepEqual(filed, { key: "A11-482", url: "https://linear.app/a11ign/issue/A11-482", team: "A11", label: "Ticket mode" });
  assert.deepEqual(sent[0].variables, { team: "A11", number: 475 }, "the parent is read by team and number");
  assert.deepEqual(sent[1].variables, { names: ["Ticket mode"], team: "team-a11" });
  assert.equal(sent[2].query, "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { identifier url } } }");
  const { id, ...input } = sent[2].variables.input as IssueRef;
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, "the create names its own id");
  assert.deepEqual({ input }, { input: { teamId: "team-a11", title: NEW.title, description: "Cancel me.", priority: 4, labelIds: ["label-team"], parentId: "uuid-475" } });
  assert.ok(sent.every(({ query }) => !query.includes("file_ticket check")), "the title is never written into a query's text");
});

test("createTicket with no parent files in tickets.pick's team, else the workspace's only team, else refuses naming tickets.pick.team", async () => {
  const picked = linear([{ data: { teams: { nodes: [{ id: "team-ops", key: "OPS" }] } } }, LABELS([label("label-workspace", "Ticket mode")]), CREATED]);
  const byPick = await linearSource({ key: "k", fetch: picked.fetch, ticketLabel: "Ticket mode", pick: { team: "OPS" } }).createTicket({ ...NEW, parent: null });
  assert.equal(byPick.team, "OPS");
  assert.deepEqual(picked.sent[0].variables, { key: "OPS" });
  assert.deepEqual((picked.sent[2].variables.input as CreatedIssueInput).labelIds, ["label-workspace"], "a workspace label serves when the team has none of its own");
  assert.equal((picked.sent[2].variables.input as IssueParentInput).parentId, undefined);
  const only = linear([{ data: { teams: { nodes: [TEAM] } } }, LABELS([label("l", "Ticket mode")]), CREATED]);
  const onlyFiled = await linearSource({ key: "k", fetch: only.fetch, ticketLabel: "Ticket mode" }).createTicket({ ...NEW, parent: null });
  assert.equal(onlyFiled.team, "A11");
  const two = linear([{ data: { teams: { nodes: [TEAM, { id: "team-ops", key: "OPS" }] } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: two.fetch, ticketLabel: "Ticket mode" }).createTicket({ ...NEW, parent: null }), /more than one team: give a parent, or set tickets\.pick\.team$/);
  assert.equal(two.sent.length, 1, "nothing was filed");
});

test("createTicket refuses, filing nothing, when the label setting is unset or no label of that name serves the team", async () => {
  const unset = linear([]);
  await assert.rejects(linearSource({ key: "k", fetch: unset.fetch }).createTicket(NEW), /^Error: tickets\.providers\.tracker\.ticketLabel is not set/);
  assert.equal(unset.sent.length, 0, "Linear was not asked");
  const lacking = linear([{ data: { issues: { nodes: [{ id: "uuid-475", team: TEAM }] } } }, LABELS([label("label-other-team", "Ticket mode", { team: "team-ops" })])]);
  await assert.rejects(linearSource({ key: "k", fetch: lacking.fetch, ticketLabel: "Ticket mode" }).createTicket(NEW), /^Error: team A11 has no label named Ticket mode \(tickets\.providers\.tracker\.ticketLabel\): nothing was filed$/);
  assert.ok(lacking.sent.every(({ query }) => !query.startsWith("mutation")), "no ticket was created");
});

test("the Linear priorities are the manifest's writer priorities, and the block's ticketLabel reaches the source", () => {
  assert.deepEqual(LINEAR_PRIORITIES, pluginNamed(defaultCatalog(), "linear")?.tooling.writer?.priorities);
  assert.equal(ticketLabelOf({ ticketLabel: " Ticket mode " }), "Ticket mode");
  assert.equal(ticketLabelOf({ ticketLabel: "  " }), null);
  assert.equal(ticketLabelOf({}), null);
  assert.equal(pluginNamed(defaultCatalog(), "linear")?.settings.ticketLabel?.key, "tickets.providers.tracker.ticketLabel");
});

const STATEFUL = (state: string) => ({ data: { issues: { nodes: [{ id: "uuid-1", state: { name: state }, team: { states: { nodes: [{ id: "s-todo", name: "Todo" }, { id: "s-cancel", name: "Canceled" }] } } }] } } });

test("setState moves the ticket to its team's state of that name, writes nothing when it is there already, and lists the states for an unknown name", async () => {
  const moving = linear([STATEFUL("Todo"), { data: { issueUpdate: { success: true } } }]);
  assert.deepEqual(await linearSource({ key: "k", fetch: moving.fetch }).setState("A11-1", "Canceled"), { from: "Todo", to: "Canceled" });
  assert.deepEqual(moving.sent[1].variables, { id: "uuid-1", stateId: "s-cancel" });
  const there = linear([STATEFUL("Canceled")]);
  assert.deepEqual(await linearSource({ key: "k", fetch: there.fetch }).setState("A11-1", "Canceled"), { from: "Canceled", to: "Canceled" });
  assert.equal(there.sent.length, 1, "nothing was written");
  const unknown = linear([STATEFUL("Todo")]);
  await assert.rejects(linearSource({ key: "k", fetch: unknown.fetch }).setState("A11-1", "Shipped"), /^Error: A11-1's team has no state named Shipped: its states are Todo, Canceled$/);
  await assert.rejects(linearSource({ key: "k", fetch: linear([{ data: { issues: { nodes: [] } } }]).fetch }).setState("A11-9", "Todo"), /Linear matched no ticket for A11-9/);
});

const RELATED = (relations: unknown[], inverse: unknown[] = []) => ({ data: { issues: { nodes: [{ id: "uuid-1", relations: { nodes: relations }, inverseRelations: { nodes: inverse } }] } } });
const OTHER = { data: { issues: { nodes: [{ id: "uuid-2" }] } } };

test("link creates the relation on the key, with the kind as a variable, and writes nothing for one that already exists", async () => {
  const fresh = linear([RELATED([]), OTHER, { data: { issueRelationCreate: { success: true } } }]);
  assert.deepEqual(await linearSource({ key: "k", fetch: fresh.fetch }).link("A11-1", "A11-2", "duplicate"), { added: true });
  assert.deepEqual(fresh.sent[2].variables, { issueId: "uuid-1", relatedIssueId: "uuid-2", type: "duplicate" });
  assert.match(fresh.sent[2].query, /type: \$type/);
  const held = linear([RELATED([{ type: "blocks", relatedIssue: { identifier: "A11-2" } }]), OTHER]);
  assert.deepEqual(await linearSource({ key: "k", fetch: held.fetch }).link("A11-1", "A11-2", "blocks"), { added: false });
  assert.equal(held.sent.length, 2, "no relation was written");
  const missingOther = linear([RELATED([]), { data: { issues: { nodes: [] } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: missingOther.fetch }).link("A11-1", "A11-404", "related"), /Linear matched no ticket for A11-404/);
});

test("alreadyLinked reads blocks and duplicate on the key alone, and related either way", () => {
  const found = { relations: { nodes: [{ type: "blocks", relatedIssue: { identifier: "A11-2" } }] }, inverseRelations: { nodes: [{ type: "related", issue: { identifier: "A11-3" } }, { type: "blocks", issue: { identifier: "A11-4" } }] } };
  assert.equal(isAlreadyLinked(found, "A11-2", "blocks"), true);
  assert.equal(isAlreadyLinked(found, "A11-2", "duplicate"), false);
  assert.equal(isAlreadyLinked(found, "A11-3", "related"), true, "a related relation stored on the other ticket");
  assert.equal(isAlreadyLinked(found, "A11-4", "blocks"), false, "A11-4 blocks A11-1 is not A11-1 blocks A11-4");
});

const DELETED = { data: { issueRelationDelete: { success: true } } };

test("A11-507: unlink deletes the outward blocks relation by its id, with the id a variable, and asks for each relation's id", async () => {
  const world = linear([RELATED([{ id: "rel-9", type: "blocks", relatedIssue: { identifier: "A11-2" } }, { id: "rel-8", type: "related", relatedIssue: { identifier: "A11-2" } }]), OTHER, DELETED]);
  assert.deepEqual(await linearSource({ key: "k", fetch: world.fetch }).unlink("A11-1", "A11-2", "blocks"), { removed: true });
  assert.match(world.sent[0].query, /relations\(includeArchived: true\) \{ nodes \{ id type relatedIssue \{ identifier \} \} \} inverseRelations\(includeArchived: true\) \{ nodes \{ id type issue/);
  assert.match(world.sent[2].query, /issueRelationDelete\(id: \$id\) \{ success \}/);
  assert.deepEqual(world.sent[2].variables, { id: "rel-9" }, "the blocks relation, not the related one beside it");
});

test("A11-507: unlink deletes a related relation stored on the other ticket, and never an inverse blocks", async () => {
  const related = linear([RELATED([], [{ id: "rel-7", type: "related", issue: { identifier: "A11-2" } }]), OTHER, DELETED]);
  assert.deepEqual(await linearSource({ key: "k", fetch: related.fetch }).unlink("A11-1", "A11-2", "related"), { removed: true });
  assert.deepEqual(related.sent[2].variables, { id: "rel-7" });
  const inverse = linear([RELATED([], [{ id: "rel-6", type: "blocks", issue: { identifier: "A11-2" } }]), OTHER]);
  assert.deepEqual(await linearSource({ key: "k", fetch: inverse.fetch }).unlink("A11-1", "A11-2", "blocks"), { removed: false }, "A11-2 blocks A11-1 is not A11-1 blocks A11-2");
  assert.equal(inverse.sent.length, 2, "no mutation was sent");
});

test("A11-507: unlink of a relation Linear does not have answers removed: false with no mutation, and a missing key throws", async () => {
  const none = linear([RELATED([]), OTHER]);
  assert.deepEqual(await linearSource({ key: "k", fetch: none.fetch }).unlink("A11-1", "A11-2", "duplicate"), { removed: false });
  assert.equal(none.sent.length, 2, "no mutation was sent");
  await assert.rejects(linearSource({ key: "k", fetch: linear([{ data: { issues: { nodes: [] } } }]).fetch }).unlink("A11-404", "A11-2", "related"), /Linear matched no ticket for A11-404/);
  const missingOther = linear([RELATED([]), { data: { issues: { nodes: [] } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: missingOther.fetch }).unlink("A11-1", "A11-404", "related"), /Linear matched no ticket for A11-404/);
});

test("A11-507: unlink throws when Linear does not delete the relation", async () => {
  const calls = { create: async () => null, query: async () => ({ issueRelationDelete: { success: false } }) as never, issue: async (identifier: string) => (identifier === "A11-1" ? RELATED([{ id: "rel-1", type: "blocks", relatedIssue: { identifier: "A11-2" } }]).data.issues.nodes[0] : { id: "uuid-2" }) as never,
    setState: async () => {}, noSuchTicket: (identifier: string) => new Error(`no ${identifier}`) };
  await assert.rejects(unlinkIssues(calls, "A11-1", { other: "A11-2", kind: "blocks" }), /^Error: Linear did not remove the relation: A11-1 blocks A11-2$/);
});

test("search with closed drops the open filter and asks for archived tickets, and keeps a closed ticket read by key", async () => {
  assert.match(searchQuery(), /first: 25, filter: \{ state: \{ type: \{ nin: \["completed", "canceled", "duplicate"\] \} \} \}\)/);
  assert.match(searchQuery({ closed: true }), /searchIssues\(term: \$term, first: 25, includeArchived: true\)/, "the open filter is dropped, and archived tickets are asked for");
  const done = { identifier: "A11-300", title: "Done one", description: null, url: "u", branchName: "b", priority: 0, state: { name: "Done", position: 5, type: "completed" }, team: { key: "A11" }, project: null, parent: null };
  const closed = linear([{ data: { searchIssues: { nodes: [] } } }, { data: { issues: { nodes: [done] } } }]);
  const closedFound = await linearSource({ key: "k", fetch: closed.fetch }).search("A11-300", { closed: true });
  assert.deepEqual(closedFound.map(({ key }) => key), ["A11-300"]);
  const open = linear([{ data: { searchIssues: { nodes: [] } } }, { data: { issues: { nodes: [done] } } }]);
  assert.deepEqual(await linearSource({ key: "k", fetch: open.fetch }).search("A11-300"), [], "without closed a closed ticket by key is left out, as before");
});

test("A11-535: a create Linear refuses for the plan's limit throws with Linear's words on the first line, so the board can tell it", async () => {
  const refused = { errors: [{ message: "usage limit exceeded", extensions: { type: "usage limit exceeded", userPresentableMessage: "You've reached the issue limit of your plan." } }] };
  const { fetch } = linear([{ data: { issues: { nodes: [{ id: "uuid-475", team: TEAM }] } } }, LABELS([label("label-team", "Ticket mode", { team: "team-a11" })]), refused]);
  const thrown = await rejectionOf(linearSource({ key: "k", fetch, ticketLabel: "Ticket mode" }).createTicket(NEW));
  assert.ok(thrown !== null, "the create throws");
  assert.match(thrown.message.split("\n", 1)[0], /usage limit exceeded/);
});

const json = (data: unknown): Response => Response.json(data, { status: 200 });

/** A Linear that applies each create and loses its answer, then refuses the same id as taken: what the plugin then asks by id, it holds. */
function losingLinear() {
  const made = new Map<string, unknown>();
  const sent: string[] = [];
  const apply = (id: string): Response => {
    if (made.has(id)) return json({ errors: [{ message: "Entity already exists" }] });
    made.set(id, { id, identifier: "A11-482", url: "https://linear.app/a11ign/issue/A11-482" });
    throw new TypeError("fetch failed", { cause: Object.assign(new Error("reset"), { code: "ECONNRESET" }) });
  };
  const fetch = (async (_url: string, init: RequestInit = {}) => {
    const { query, variables } = JSON.parse(String(init.body)) as IdentifiedRequest;
    sent.push(query);
    if (query.startsWith("mutation")) return apply(variables.input?.id ?? present(variables.id, "the issue id in the request"));
    if (query.includes("issue(id: $id)")) return json({ data: { issue: made.get(present(variables.id, "the issue id in the request")) ?? null } });
    if (query.includes("comment(id: $id)")) return json({ data: { comment: made.get(present(variables.id, "the issue id in the request")) ?? null } });
    if (query.includes("issueLabels")) return json(LABELS([label("label", "Ticket mode")]));
    return json({ data: { issues: { nodes: [{ id: "uuid-475", team: TEAM }] } } });
  }) as typeof globalThis.fetch;
  return { fetch, made, sent };
}

/** The board's client with no real waits, so a lost create is tried again at once. */
const retrying = (): ServiceCall => {
  const client = createOutsideClient({ sleep: async () => {}, ledger: createCallLedger() });
  return (attempt, options) => client.call("linear", attempt, options);
};

test("HEY-272: a ticket whose create was applied and its answer lost is filed once, and the call succeeds", async () => {
  const world = losingLinear();
  const filed = await linearSource({ key: "k", fetch: world.fetch, outside: retrying(), ticketLabel: "Ticket mode" }).createTicket(NEW);
  assert.equal(filed.key, "A11-482");
  assert.equal(world.made.size, 1, "one ticket");
  assert.equal(world.sent.filter((query) => query.startsWith("mutation")).length, 2, "the create was tried again");
});

test("HEY-272: a comment that was applied and its answer lost is posted once, and the call succeeds", async () => {
  const world = losingLinear();
  await linearSource({ key: "k", fetch: world.fetch, outside: retrying() }).comment("A11-475", "body");
  assert.equal(world.made.size, 1, "one comment");
});

test("HEY-272: a create whose every answer is lost and whose thing Linear does not hold fails with the create's own error", async () => {
  const fetch = (async (_url: string, init: RequestInit = {}) => {
    const { query } = JSON.parse(String(init.body)) as QueryText;
    if (query.startsWith("mutation")) throw new TypeError("fetch failed", { cause: Object.assign(new Error("reset"), { code: "ECONNRESET" }) });
    if (query.includes("comment(id: $id)")) return Response.json({ errors: [{ message: "Entity not found" }] }, { status: 200 });
    return Response.json({ data: { issues: { nodes: [{ id: "uuid-475" }] } } }, { status: 200 });
  }) as typeof globalThis.fetch;
  await assert.rejects(linearSource({ key: "k", fetch, outside: retrying() }).comment("A11-475", "body"), /^TypeError: fetch failed$/);
});

test("HEY-272: a create Linear refuses at once is not looked up by id", async () => {
  const { fetch, sent } = linear([{ data: { issues: { nodes: [{ id: "uuid-475" }] } } }, { errors: [{ message: "not allowed" }] }]);
  await assert.rejects(linearSource({ key: "k", fetch }).comment("A11-475", "body"), /not allowed/);
  assert.equal(sent.length, 2);
});

test("HEY-465: a relation refused only because an issue is archived is marked, and keeps its message", async () => {
  assert.deepEqual(await refusedFor("issue archived"), { message: "Linear answered 200: issue archived", marked: true });
  assert.deepEqual(await refusedFor("Issue Archived"), { message: "Linear answered 200: Issue Archived", marked: true });
  const others = [await refusedFor("Access denied"), await refusedFor("issue archived", "Access denied")];
  assert.deepEqual(others.map(({ marked }) => marked), [false, false]);
});

const BLOCKED = { data: { issues: { nodes: [{ id: "uuid-1", inverseRelations: { nodes: [] } }] } } };
const BLOCKER = { data: { k0: { nodes: [{ id: "uuid-2" }] } } };

/** The markers of `addBlockers` when Linear refuses its relation with `messages`. */
const blockedMarks = (...messages: string[]) => markedBy([BLOCKED, BLOCKER, { errors: messages.map((message) => ({ message })) }], (source) => source.addBlockers("A11-1", ["A11-2"]));

/** The markers on what a `write` of the Linear source throws when Linear answers `pages`. */
async function markedBy(pages: unknown[], write: SourceWrite) {
  const { fetch } = linear(pages);
  const source = linearSource({ key: "k", fetch });
  const error = await rejectionOf(write(source));
  assert.ok(error);
  const { ticketArchived, ticketMissing } = error as TicketArchivedError;
  return { archived: ticketArchived === true, missing: ticketMissing === true };
}

/** The markers of a comment Linear refuses with `message` on a ticket read as `ticket`. */
const commentMarks = (ticket: Record<string, unknown>, message = "Entity not found") =>
  markedBy([{ data: { issues: { nodes: [{ id: "uuid-1", ...ticket }] } } }, { errors: [{ message }] }], (source) => source.comment("A11-1", "body"));

const CLOSED_AND_ARCHIVED = { archivedAt: "2026-01-01T00:00:00.000Z", trashed: null, state: { type: "completed" } };

test("HEY-555: addBlockers refused only because an issue is archived is marked, and no other refusal is", async () => {
  const marks = [await blockedMarks("issue archived"), await blockedMarks("Access denied"), await blockedMarks("issue archived", "Access denied")];
  assert.deepEqual(marks.map(({ archived }) => archived), [true, false, false]);
});

test("HEY-555: a comment refused with Entity not found on a closed, archived ticket is marked archived, and on a deleted or unarchived one missing", async () => {
  assert.deepEqual(await commentMarks(CLOSED_AND_ARCHIVED), { archived: true, missing: false });
  assert.deepEqual(await commentMarks({ ...CLOSED_AND_ARCHIVED, trashed: true }), { archived: false, missing: true });
  assert.deepEqual(await commentMarks({ ...CLOSED_AND_ARCHIVED, archivedAt: null }), { archived: false, missing: true });
});

test("HEY-555: a comment on a closed, archived ticket refused for another reason carries neither marker", async () => {
  assert.deepEqual(await commentMarks(CLOSED_AND_ARCHIVED, "Access denied"), { archived: false, missing: false });
});
