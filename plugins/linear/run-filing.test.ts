// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- Linear is a recorded `fetch` that answers GraphQL from pages in order; nothing reaches Linear
import { test } from "node:test";
import assert from "node:assert/strict";
import { LINEAR_API, linearSource } from "./linear.ts";
import type { QueryBody } from "./tracker-writes.types.ts";

/** A Linear that answers each GraphQL request with the next of `pages`, recording each request's query and variables. */
function linear(pages: unknown[]) {
  const sent: QueryBody[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    assert.equal(url, LINEAR_API);
    sent.push(JSON.parse(String(init.body)));
    return Response.json(pages.shift() ?? { errors: [{ message: "no page left" }] }, { status: 200 });
  }) as typeof globalThis.fetch;
  return { sent, filer: linearSource({ key: "k", fetch, ticketLabel: "Ticket mode" }).runFiling! };
}

const TEAM = { id: "team-a11", key: "A11" };
const ONE_TEAM = { data: { teams: { nodes: [TEAM] } } };
const PROJECTS = (nodes: unknown[]) => ({ data: { projects: { nodes } } });
const LABELS = (nodes: unknown[]) => ({ data: { issueLabels: { nodes } } });
const FILED = { identifier: "A11-7", url: "https://linear.app/x/A11-7" };
const TICKET = { title: "T", description: "D", priority: "high", team: null, parent: null, project: "Board", labels: ["Goal: speed"] } as const;

test("HEY-285: a writer's ticket carries the project and labels it names, and never the instance's ticket label", async () => {
  const { filer, sent } = linear([ONE_TEAM, PROJECTS([{ id: "p1" }]), LABELS([{ id: "goal", team: null }])]);
  assert.deepEqual(await filer.resolve(TICKET), { team: "A11", input: { title: "T", description: "D", priority: 2, teamId: "team-a11", projectId: "p1", labelIds: ["goal"] } });
  assert.deepEqual(sent.map(({ variables }) => variables), [{}, { name: "Board" }, { name: "Goal: speed" }], "the ticket label Ticket mode is never asked for");
});

test("HEY-285: an existing parent gives its team and id; a project or label Linear lacks is refused", async () => {
  const child = linear([{ data: { issues: { nodes: [{ id: "uuid-1", team: TEAM }] } } }]);
  const { input } = await child.filer.resolve({ ...TICKET, project: null, labels: [], parent: "A11-1" });
  assert.deepEqual([input.teamId, input.parentId, "labelIds" in input], ["team-a11", "uuid-1", false]);
  await assert.rejects(linear([ONE_TEAM, PROJECTS([])]).filer.resolve(TICKET), /no project named Board/);
  await assert.rejects(linear([ONE_TEAM, PROJECTS([{ id: "p" }]), LABELS([])]).filer.resolve(TICKET), /no label named Goal: speed/);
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
