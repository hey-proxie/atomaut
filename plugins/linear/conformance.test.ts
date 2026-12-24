// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- Linear is a recorded `fetch` that answers GraphQL from a small in-memory workspace; nothing reaches Linear
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTrackerConformance } from "../../src/plugins/conformance/tracker.ts";
import { fakePluginDeps } from "../../src/plugins/fakes/deps.ts";
import { defaultCatalog, pluginNamed } from "../../src/plugins/registry.ts";
import { create } from "./index.ts";

type Held = {
  id: string; identifier: string; title: string; description: string; state: string; blockedBy: string[]; comments: { body: string; createdAt: string }[]; relations?: { type: string; other: string }[];
  /** When the ticket was archived: Linear's `archivedAt`, absent while it is not. */
  archivedAt?: string;
};

const STATES = [{ id: "s-todo", name: "Todo", type: "unstarted", position: 1 }, { id: "s-done", name: "Done", type: "completed", position: 5 }];
/** What `setup` made in the workspace. */
type Made = { states: { name: string; type: string }[]; labels: string[] };
const TYPE_OF: Record<string, string> = { Todo: "unstarted", Done: "completed" };

/**
 * A Linear workspace of the tickets named, and the `fetch` that answers the plugin's requests from it.
 * @param identifiers the identifiers of the tickets the workspace starts with
 */
function workspace(...identifiers: string[]) {
  const held = new Map<string, Held>(identifiers.map((identifier, index) => [identifier, { id: `uuid-${index + 1}`, identifier, title: `Title ${identifier}`, description: `About ${identifier}`, state: "Todo", blockedBy: [], comments: [] }]));
  const byId = (id: string) => [...held.values()].find((entry) => entry.id === id);
  const made: Made = { states: [], labels: [] };
  const relationId = (entry: Held, type: string, other: string) => `${entry.id}|${type}|${other}`;
  const node = (entry: Held) => ({
    id: entry.id, identifier: entry.identifier, title: entry.title, description: entry.description, updatedAt: "2026-10-21T12:00:00.000Z", url: `https://linear.app/x/issue/${entry.identifier}`, branchName: entry.identifier.toLowerCase(), priority: 2,
    state: { name: entry.state, position: entry.state === "Done" ? 5 : 1, type: TYPE_OF[entry.state] }, team: { id: `team-${entry.identifier.split("-")[0]}`, key: entry.identifier.split("-")[0], states: { nodes: STATES } },
    relations: { nodes: (entry.relations ?? []).map(({ type, other }) => ({ id: relationId(entry, type, other), type, relatedIssue: { identifier: other, archivedAt: null, state: { type: TYPE_OF[held.get(other)?.state ?? "Todo"] } } })), pageInfo: { hasNextPage: false } },
    project: null, assignee: { id: "u-1", name: "Dan Beck" }, parent: null, children: { nodes: [] }, labels: { nodes: [] }, attachments: { nodes: [] },
    archivedAt: entry.archivedAt ?? null, completedAt: entry.state === "Done" ? "2026-10-20T12:00:00.000Z" : null, canceledAt: null,
    comments: { nodes: entry.comments.map((comment) => ({ ...comment, user: { name: "Dan Beck" }, externalUser: null, botActor: null })), pageInfo: { hasNextPage: false, endCursor: null } },
    inverseRelations: { nodes: entry.blockedBy.map((blocker) => ({ type: "blocks", issue: { identifier: blocker, branchName: blocker.toLowerCase(), state: { type: TYPE_OF[held.get(blocker)?.state ?? "Todo"], name: held.get(blocker)?.state ?? "Todo" }, attachments: { nodes: [] } } })), pageInfo: { hasNextPage: false } },
  });
  const open = () => [...held.values()].filter((entry) => TYPE_OF[entry.state] !== "completed");
  const page = (entries: Held[]) => ({ nodes: entries.map(node), pageInfo: { hasNextPage: false, endCursor: null } });
  const lookup = (team: string, number: number) => held.get(`${team}-${number}`);
  const answer = (text: string, variables: Record<string, unknown>): unknown => {
    if (text.startsWith("mutation")) return mutate(text, variables);
    if (text === "query { viewer { id name email } }") return { viewer: { id: "u-1", name: "Dan Beck", email: "dan@example.invalid" } };
    if (text.includes("viewer { assignedIssues")) return { viewer: { assignedIssues: page(open()) } };
    if (text.includes("projects(first:")) return { projects: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } };
    if (text.includes("searchIssues(")) return { searchIssues: { nodes: open().map(node) } };
    const setupRead = setupReadOf({ text, title: variables.title }, made, [...held.values()]);
    if (setupRead !== undefined) return setupRead;
    if (text.includes("issueLabels(")) return { issueLabels: { nodes: [{ id: "label-ticket-mode", team: null }] } };
    const kept = () => [...held.values()].filter((entry) => entry.archivedAt === undefined);
    if (text.includes("updatedAt: { gte: $since }")) return { issues: page(kept().filter((entry) => node(entry).updatedAt >= String(variables.since))) };
    if (text.includes("nodes { id } pageInfo")) return { issues: page(kept()) };
    if (text.includes('type: { in: ["completed", "canceled", "duplicate"]')) return { issues: page(kept().filter((entry) => TYPE_OF[entry.state] === "completed")) };
    if (text.includes("nodes { assignee { id name } } pageInfo")) return { issues: { nodes: open().map(() => ({ assignee: { id: "u-1", name: "Dan Beck" } })), pageInfo: { hasNextPage: false, endCursor: null } } };
    if (text.includes("$after: String")) return { issues: page(open()) };
    if (text.includes("$team: String!, $number: Float!")) {
      const found = lookup(String(variables.team), Number(variables.number));
      return { issues: { nodes: found === undefined ? [] : [node(found)] } };
    }
    const aliases = [...text.matchAll(/k(\d+): issues/g)].map((match) => Number(match[1]));
    return Object.fromEntries(aliases.map((index) => {
      const found = lookup(String(variables[`t${index}`]), Number(variables[`n${index}`]));
      return [`k${index}`, { nodes: found === undefined ? [] : [node(found)] }];
    }));
  };
  const mutate = (text: string, variables: Record<string, unknown>): unknown => {
    if (text.includes("workflowStateCreate") || text.includes("issueLabelCreate")) return setupWrite(variables.input as Made["states"][number], made);
    if (text.includes("issueUpdate")) return updateIssue(variables);
    if (text.includes("commentCreate")) {
      byId(String(variables.issueId))!.comments.push({ body: String(variables.body), createdAt: new Date(Date.UTC(2026, 9, 21, 12, 0, comments += 1)).toISOString() });
      return { commentCreate: { success: true } };
    }
    if (text.includes("issueRelationCreate")) return createRelation(variables);
    if (text.includes("issueCreate")) return createIssue(variables);
    const deletion = Object.keys(deletions).find((name) => text.includes(name));
    if (deletion !== undefined) return deletions[deletion](variables);
    if (text.includes("issueArchive")) {
      byId(String(variables.id))!.archivedAt = "2026-12-05T12:00:00.000Z";
      return { issueArchive: { success: true } };
    }
    throw new Error(`the workspace does not answer: ${text}`);
  };
  const deletions: Record<string, (variables: Record<string, unknown>) => unknown> = {
    attachmentDelete: () => ({ attachmentDelete: { success: true } }),
    issueRelationDelete: (variables) => deleteRelation(String(variables.id)),
  };
  const deleteRelation = (id: string) => {
    const [fromId, type, other] = id.split("|");
    const from = byId(fromId)!;
    from.relations = (from.relations ?? []).filter((relation) => relationId(from, relation.type, relation.other) !== id);
    held.get(other)!.blockedBy = held.get(other)!.blockedBy.filter((blocker) => type !== "blocks" || blocker !== from.identifier);
    return { issueRelationDelete: { success: true } };
  };
  const updateIssue = (variables: Record<string, unknown>) => {
    const entry = byId(String(variables.id))!;
    const input = (variables.input ?? {}) as { title?: string; description?: string };
    if (variables.stateId !== undefined) entry.state = STATES.find(({ id }) => id === variables.stateId)!.name;
    if (input.title !== undefined) entry.title = input.title;
    if (input.description !== undefined) entry.description = input.description;
    return { issueUpdate: { success: true } };
  };
  const createRelation = (variables: Record<string, unknown>) => {
    const [from, to] = [byId(String(variables.issueId))!, byId(String(variables.relatedIssueId))!];
    if ((variables.type ?? "blocks") === "blocks") to.blockedBy.push(from.identifier);
    from.relations = [...(from.relations ?? []), { type: String(variables.type ?? "blocks"), other: to.identifier }];
    return { issueRelationCreate: { success: true } };
  };
  const createIssue = (variables: Record<string, unknown>) => {
    const input = variables.input as { teamId: string; title: string; description: string };
    const identifier = `${input.teamId.replace(/^team-/, "")}-${held.size + 1}`;
    held.set(identifier, { id: `uuid-${held.size + 1}`, identifier, title: input.title, description: input.description, state: "Todo", blockedBy: [], comments: [] });
    return { issueCreate: { success: true, issue: { identifier, url: `https://linear.app/x/issue/${identifier}` } } };
  };
  let comments = 0;
  const requests: { query: string; variables: Record<string, unknown> }[] = [];
  const fetch = (async (_url: string, init: RequestInit = {}) => {
    const { query, variables } = JSON.parse(String(init.body)) as { query: string; variables: Record<string, unknown> };
    requests.push({ query, variables });
    return new Response(JSON.stringify({ data: answer(query, variables) }), { status: 200 });
  }) as typeof globalThis.fetch;
  return { fetch, requests, held };
}

const KEY_FILE = "/k/linear.key";
const depsOver = (fetch: typeof globalThis.fetch) => fakePluginDeps({ fetch, readFile: (path) => (path === KEY_FILE ? "lin_api_x\n" : (() => { throw new Error("ENOENT"); })()) });

/**
 * What `setup` reads of the team TST for the query and the title it asks for, over what was `made` and the tickets `held`, or undefined for any other query.
 * @param query the query and the title it asks for
 * @param query.text the query text
 * @param query.title the title the query asks for
 * @param made what setup made in the workspace
 * @param held the tickets in the workspace
 */
function setupReadOf({ text, title }: Readonly<{ text: string; title: unknown }>, made: Made, held: readonly Held[]): unknown {
  if (text.includes("title: { eq: $title }")) return { issues: { nodes: held.filter((entry) => entry.title === title).map(({ identifier }) => ({ identifier })) } };
  if (text.includes("teams(first:")) return { teams: { nodes: [{ id: "team-TST", key: "TST" }] } };
  if (text.includes("workflowStates(")) return { workflowStates: { nodes: [...STATES, ...made.states] } };
  if (text.includes("issueLabels(first: 250")) return { issueLabels: { nodes: made.labels.map((name) => ({ name, isGroup: false })) } };
  return undefined;
}

/**
 * A state or a label `setup` creates, kept in `made`: a state is the `input` with a type.
 * @param input the state or label to create
 * @param made what setup made in the workspace
 */
function setupWrite(input: Readonly<{ name: string; type?: string }>, made: Made): unknown {
  if (input.type === undefined) {
    made.labels.push(input.name);
    return { issueLabelCreate: { success: true } };
  }
  made.states.push({ name: input.name, type: input.type });
  return { workflowStateCreate: { success: true } };
}

test("the Linear plugin passes the tracker contract suite, every check of it that its operations take part in", async () => {
  const world = workspace("TST-1", "TST-2", "TST-3");
  world.held.get("TST-3")!.state = "Done";
  const source = create({ key: { path: KEY_FILE }, ticketLabel: "Ticket mode" }, depsOver(world.fetch));
  const writing = pluginNamed(defaultCatalog(), "linear")?.tooling.writer;
  assert.ok(writing !== undefined, "the manifest declares the writer tooling");
  const result = await runTrackerConformance(source, { known: "TST-1", missing: "TST-404", other: "TST-2", closed: "TST-3", team: "TST" }, writing);
  assert.deepEqual(result.skipped, [], "Linear implements every optional operation and declares its writing, so the suite skips none");
  assert.ok(result.passed.includes("writing reads a created ticket's key back by the shape it declares"));
  assert.ok(result.passed.includes("complete finishes a ticket once and leaves a finished one alone"));
  assert.ok(result.passed.includes("texts answers each key's description and updatedAt, as read gives the description, and leaves out a key with no ticket"));
  assert.ok(result.passed.includes("detachPlan of a title the ticket has no attachment under changes nothing and is no error"));
  assert.ok(result.passed.includes("readComments answers each comment's author, ISO time and body, and is refused for a key the tracker has none of"));
  assert.ok(result.passed.includes("changedSince answers each ticket updated since a time with its key and ISO updatedAt, and none for a time ahead"));
  assert.ok(result.passed.includes("addBlockers records a relation once, and again without error"));
  assert.ok(["projects lists the open projects by id and name", "projectPage pages a project's tickets", "search of no words finds nothing"].every((check) => result.passed.includes(check)), "the project picker's reads pass (A11-378)");
  assert.ok(["createTicket files a ticket under its parent, in the parent's team, which read gives back with its title", "setState to the state a ticket is in writes nothing, and a state its team lacks is refused",
    "link adds a relation once, and is refused for a key the tracker has none of", "link of blocks is read back by blockers as a blocker of the other ticket"].every((check) => result.passed.includes(check)), "contract 1.10's writes pass (A11-476)");
  assert.ok(["unlink removes a relation link made, once, and is refused for a key the tracker has none of", "unlink of blocks is read back by blockers as no longer a blocker"].every((check) => result.passed.includes(check)),
    "contract 1.12's unlink passes (A11-507)");
  assert.ok(world.requests.some(({ query }) => query.includes("issueRelationDelete")), "the suite's unlink deleted a relation in the recorded workspace");
  assert.ok(result.passed.includes("claim records the claimant, claims reads the latest one back, and a repeated claim changes nothing"));
  assert.ok(["activeTicketCount answers a count, and a limit or null", "closedTickets lists closed tickets that closed before the time asked, each with its open sub-issues counted",
    "archive of a closed ticket leaves it read by key and out of the closed list, and archiving it again is no error"].every((check) => result.passed.includes(check)), "contract 1.11's upkeep passes (A11-535)");
  assert.equal(world.held.get("TST-3")?.archivedAt, "2026-12-05T12:00:00.000Z", "the suite's archive archived the closed ticket in the recorded workspace");
  assert.deepEqual(world.held.get("TST-1")?.comments.map(({ body }) => body).filter((body) => body.startsWith("atomaut: claimed")), ["atomaut: claimed by conformance.a", "atomaut: claimed by conformance.b"], "the repeated claim wrote no comment");
  assert.equal(world.held.get("TST-1")?.state, "Done", "the suite's complete moved the ticket in the recorded workspace");
});
