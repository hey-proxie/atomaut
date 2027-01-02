import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { testEach } from "../../../src/lib/test-each.ts";
import { fileRunTickets } from "../../../src/ticket-mode/run-filing/file.ts";
import { writtenTicketsOf } from "../../../src/ticket-mode/run-filing/tickets.ts";
import { LINEAR_API, linearSource } from "../linear.ts";
import { label, labelsAsked } from "./fake-labels.test.support.ts";
import type { FoundLabel } from "./team-label.types.ts";
import type { QueryBody } from "./tracker-writes.types.ts";

const TEAM = { id: "team-a11", key: "A11" };
const ONE_TEAM = { data: { teams: { nodes: [TEAM] } } };
const PROJECTS = (nodes: unknown[]) => ({ data: { projects: { nodes } } });
const LABELS = (...nodes: unknown[]) => ({ data: { issueLabels: { nodes } } });
const FILED = { identifier: "A11-7", url: "https://linear.app/x/A11-7" };
const TICKET = { title: "T", description: "D", priority: "high", team: null, parent: null, project: "Board", labels: ["Goal: speed"] } as const;

test("HEY-285: a writer's ticket carries the project and labels it names, and never the instance's ticket label", async () => {
  const { filer, sent } = linear([ONE_TEAM, PROJECTS([{ id: "p1" }]), LABELS(label("goal", "Goal: speed"))]);
  assert.deepEqual(await filer.resolve(TICKET), { team: "A11", input: { title: "T", description: "D", priority: 2, teamId: "team-a11", projectId: "p1", labelIds: ["goal"] } });
  assert.deepEqual(sent.map(({ variables }) => variables), [{}, { name: "Board" }, { names: ["Goal: speed"], team: "team-a11" }], "the ticket label Ticket mode is never asked for");
});

test("HEY-285: an existing parent gives its team and id; a project Linear lacks is refused, and so is a label read that fails", async () => {
  const child = linear([{ data: { issues: { nodes: [{ id: "uuid-1", team: TEAM }] } } }]);
  const { input } = await child.filer.resolve({ ...TICKET, project: null, labels: [], parent: "A11-1" });
  assert.deepEqual([input.teamId, input.parentId, "labelIds" in input], ["team-a11", "uuid-1", false]);
  await assert.rejects(linear([ONE_TEAM, PROJECTS([])]).filer.resolve(TICKET), /no project named Board/);
  await assert.rejects(linear([ONE_TEAM, PROJECTS([{ id: "p" }])]).filer.resolve(TICKET), /no page left/);
});

test("HEY-285: create files under the id it is given, as a child of the parent's id, and a ticket already there is not filed again", async () => {
  const missing = { errors: [{ message: "Entity not found: Issue - Could not find referenced Issue." }] };
  const made = linear([missing, { data: { issueCreate: { success: true, issue: FILED } } }]);
  const resolved = { team: "A11", input: { title: "T", teamId: "team-a11" } };
  assert.deepEqual(await made.filer.create(resolved, { id: "the-id", parentId: "parent-id" }), { key: "A11-7", url: FILED.url });
  assert.deepEqual(made.sent[1].variables, { input: { id: "the-id", title: "T", teamId: "team-a11", parentId: "parent-id" } });
  const there = linear([{ data: { issue: FILED } }]);
  const filed = await there.filer.create(resolved, { id: "the-id", parentId: null });
  assert.equal(filed.key, "A11-7");
  assert.equal(there.sent.length, 1, "nothing was created");
  const down = linear([{ errors: [{ message: "Internal server error" }] }]);
  await assert.rejects(down.filer.create(resolved, { id: "the-id", parentId: null }), /Internal server error/);
});

/** The GraphQL request a `body` holds. */
const requestOf = (body: unknown): QueryBody => JSON.parse(String(body));

/**
 * A Linear of one team, holding `labels`, that files what it is given and keeps each create's input.
 * @param labels the labels it holds
 * @param ticketLabel the instance's ticket label
 */
function workspace(labels: readonly FoundLabel[], ticketLabel = "Ticket mode") {
  const created: Record<string, unknown>[] = [];
  const answer = ({ query, variables }: QueryBody): unknown => {
    if (query.includes("issueLabels(")) return { issueLabels: { nodes: labelsAsked(labels, variables) } };
    if (query.includes("teams(")) return { teams: { nodes: [TEAM] } };
    if (query.includes("issueCreate")) {
      created.push(variables.input as Record<string, unknown>);
      return { issueCreate: { success: true, issue: FILED } };
    }
    return { issue: null };
  };
  const respond = (body: unknown) => Response.json({ data: answer(requestOf(body)) });
  const fetch = (async (_url: string, init: RequestInit = {}) => respond(init.body)) as typeof globalThis.fetch;
  return { created, source: linearSource({ key: "k", fetch, ticketLabel }) };
}

const HELD = [label("speed", "Speed", { parent: "Goal" }), label("bug", "Bug")];
const WRITTEN = { ...TICKET, project: null };

test("HEY-579: a ticket with an unknown label beside known ones is filed with the known, and names the unknown ones on one line", async () => {
  const { source, created } = workspace(HELD);
  const tickets = writtenTicketsOf([{ ref: "a", title: "T", description: "D\n", priority: "high", labels: ["Nope", "Goal › Speed", "Other", "Speed", "Nope", "Bug"] }]);
  assert.ok(typeof tickets !== "string", String(tickets));
  const filed = await fileRunTickets({ source, dir: temporaryDirectory("left-out-"), tickets, team: null, stopped: () => false });
  assert.deepEqual([filed.keys, filed.problem], [["A11-7"], null]);
  assert.deepEqual(created.map(({ labelIds, description }) => [labelIds, description]), [[["speed", "bug"],
    "D\n\n## Labels left out\n\nThe board filed this ticket without these labels, which team A11 does not have: `Nope`, `Other`."]]);
});

test("HEY-579: a ticket whose every label is found keeps its description, and one with none found is filed without labels", async () => {
  const { source } = workspace(HELD);
  const all = await source.runFiling.resolve({ ...WRITTEN, labels: ["Bug"] });
  assert.equal(all.input.description, "D");
  const none = await source.runFiling.resolve({ ...WRITTEN, labels: ["Nope"] });
  assert.equal("labelIds" in none.input, false);
});

test("HEY-579: a writer's ticket that names the board's own label on a team without it is refused, naming the setting", async () => {
  const { source } = workspace(HELD);
  for (const name of ["Ticket mode", "Goal › Ticket mode", "Goal/Ticket mode"]) {
    await assert.rejects(source.runFiling.resolve({ ...WRITTEN, labels: [name] }),
      /^Error: team A11 has no label named Ticket mode \(tickets\.providers\.tracker\.ticketLabel\): nothing was filed$/, name);
  }
});

test("HEY-579: a writer's ticket that names the board's own label by its group is given it when the team has it", async () => {
  const { source } = workspace([...HELD, label("mode", "Ticket mode")]);
  const { input } = await source.runFiling.resolve({ ...WRITTEN, labels: ["Goal › Ticket mode"] });
  assert.deepEqual(input.labelIds, ["mode"]);
});

test("HEY-579: a ticket label set with its group still refuses a writer's ticket that names it plainly", async () => {
  const { source } = workspace(HELD, "Goal › Ticket mode");
  await assert.rejects(source.runFiling.resolve({ ...WRITTEN, labels: ["Ticket mode"] }), /has no label named Goal › Ticket mode \(tickets/);
});

/** Linear's answer to the label look-up with the one label `node` spells, in the shape its GraphQL query asks for: `id name isGroup team { id } parent { name }`. */
const LABEL_ANSWER = (node: string) => JSON.parse(`{"data":{"issueLabels":{"nodes":[${node}]}}}`) as unknown;

testEach("HEY-691: the board's label is found however its group is written", [
  { name: "a workspace label in the group Goal", node: '{"id":"mode","name":"Ticket mode","isGroup":false,"team":null,"parent":{"name":"Goal"}}' },
  { name: "a team label in no group, as team HEY holds it", node: '{"id":"mode","name":"Ticket mode","isGroup":false,"team":{"id":"team-a11"},"parent":null}' },
], async ({ node }) => {
  for (const name of ["Ticket mode", "Goal › Ticket mode", "Goal/Ticket mode"]) await assertFound(node, name);
});

/** Asserts that a ticket labelled `name` is filed with the label when Linear answers `node`. */
async function assertFound(node: string, name: string) {
  const { filer } = linear([ONE_TEAM, LABEL_ANSWER(node)]);
  const { input } = await filer.resolve({ ...WRITTEN, labels: [name] });
  assert.deepEqual(input.labelIds, ["mode"], name);
}

/** A Linear that answers each GraphQL request with the next of `pages`, recording each request's query and variables. */
function linear(pages: unknown[]) {
  const { fetch, sent } = recorded(pages);
  return { sent, filer: linearSource({ key: "k", fetch, ticketLabel: "Ticket mode" }).runFiling };
}

/**
 * A fetch that answers each GraphQL request with the next of `pages`, and the requests it was sent.
 * @param pages the answers, in order
 */
function recorded(pages: unknown[]) {
  const sent: QueryBody[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    assert.equal(url, LINEAR_API);
    sent.push(JSON.parse(String(init.body)));
    return Response.json(pages.shift() ?? { errors: [{ message: "no page left" }] }, { status: 200 });
  }) as typeof globalThis.fetch;
  return { fetch, sent };
}

test("HEY-579: a writer's ticket with no team and no parent is filed in the team tickets.pick names", async () => {
  const { fetch, sent } = recorded([{ data: { teams: { nodes: [{ id: "team-ops", key: "OPS" }] } } }]);
  const { runFiling } = linearSource({ key: "k", fetch, pick: { team: "OPS" } });
  const { team } = await runFiling.resolve({ ...WRITTEN, labels: [] });
  assert.equal(team, "OPS");
  assert.deepEqual(sent.map(({ variables }) => variables), [{ key: "OPS" }]);
});
