// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `fetch` and `security` are injected; nothing reaches Linear or the Keychain
import { test } from "node:test";
import type { ScopeQuery, SentQuery, SourceAt } from "./linear.test.types.ts";
import { labelledQuery, linearSource, pickQuery, scopedQuery, searchQuery } from "./linear.ts";
import { node, queried, linear } from "./linear/linear-fixture.ts";
import type { PickScope } from "../../src/ticket-mode/settings/index.types.ts";
import assert from "node:assert/strict";

test("assigned() reads every page of the key's own open tickets, each with its assignee, sending the key and nothing else", async () => {
  const { fetch, requests } = linear([
    { data: { viewer: { assignedIssues: { nodes: [node("NBF-1"), node("VE-2", { project: null })], pageInfo: { hasNextPage: true, endCursor: "c1" } } } } },
    { data: { viewer: { assignedIssues: { nodes: [node("NBF-3")], pageInfo: { hasNextPage: false, endCursor: null } } } } },
  ]);
  const tickets = await linearSource({ key: "lin_api_secret", fetch }).assigned();
  assert.deepEqual(tickets.map((t) => t.key), ["NBF-1", "VE-2", "NBF-3"]);
  assert.equal(tickets[1].project, null);
  assert.equal(tickets[0].branch, "nbf-1", "the branch Linear links a pull request by");
  assert.equal(requests.length, 2);
  assert.equal((requests[0].init.headers as Record<string, string>).Authorization, "lin_api_secret");
  const second = JSON.parse(String(requests[1].init.body));
  assert.equal(second.variables.after, "c1", "the second page starts where the first ended");
  assert.match(second.query, /nin: \["completed", "canceled", "duplicate"\]/, "finished tickets are not offered, nor duplicates, which Linear types on their own");
  assert.ok(queried(requests).query.includes("viewer { assignedIssues"), "the key's own tickets: a workspace's every open ticket is too large to list (A11-108)");
});

test("A11-108: each ticket names its assignee, read with the list, and an unassigned ticket has a null assignee", async () => {
  const { fetch, requests } = linear([{ data: { viewer: { assignedIssues: { nodes: [
    node("NBF-1", { assignee: { id: "u-1", name: "Dan Beck" } }),
    node("NBF-2", { assignee: null }),
    node("NBF-3"),
  ], pageInfo: { hasNextPage: false, endCursor: null } } } } }]);
  const [assigned, nobody, unread] = await linearSource({ key: "k", fetch }).assigned();
  assert.deepEqual(assigned.assignee, { id: "u-1", name: "Dan Beck" });
  assert.equal(nobody.assignee, null, "a ticket nobody has been given is unassigned");
  assert.equal(unread.assignee, null, "an answer that names no assignee reads as unassigned");
  assert.equal(requests.length, 1, "read with the list, not one request per ticket");
  assert.ok(queried(requests).query.includes("assignee { id name }"), "the assignee is asked for in the list's own request");
});

test("each ticket names the files uploaded to it, read in the same request as the list, and not its other links, such as a pull request", async () => {
  const { fetch, requests } = linear([{ data: { viewer: { assignedIssues: { nodes: [
    node("NBF-1", { attachments: { nodes: [
      { url: "https://uploads.linear.app/org/a/plan", title: "NBF-1-0001-plan-fit-to-view.md" },
      { url: "https://github.com/netboxlabs/nbl-ui-netbox/pull/1", title: "feat: fit to view" },
    ] } }),
    node("NBF-2"),
  ], pageInfo: { hasNextPage: false, endCursor: null } } } } }]);
  const [one, two] = await linearSource({ key: "k", fetch }).assigned();
  assert.deepEqual(one.uploads, ["NBF-1-0001-plan-fit-to-view.md"]);
  assert.deepEqual(two.uploads, [], "a ticket with nothing attached has no uploads");
  assert.equal(requests.length, 1, "read with the list, not one request per ticket");
});

test("A11-76: each ticket carries its open sub-issues, read with the list in the same request, counting none finished, canceled or a duplicate", async () => {
  const { fetch, requests } = linear([{ data: { viewer: { assignedIssues: { nodes: [
    node("A11-24", { children: { nodes: [{ identifier: "A11-25" }, { identifier: "A11-26" }] } }),
    node("A11-30", { children: { nodes: [] } }),
    node("A11-31"),
  ], pageInfo: { hasNextPage: false, endCursor: null } } } } }]);
  const [epic, done, unread] = await linearSource({ key: "k", fetch }).assigned();
  assert.deepEqual(epic.children, ["A11-25", "A11-26"], "a parent names its open sub-issues, so the board counts them");
  assert.deepEqual(done.children, [], "an epic whose sub-issues are all done or canceled has none open, and is an ordinary ticket again");
  assert.deepEqual(unread.children, [], "an answer that holds no children reads as none");
  assert.equal(requests.length, 1, "read with the list, not one request per ticket");
  const { query } = JSON.parse(String(requests[0].init.body));
  assert.ok(query.includes('children(first: 50, filter: { state: { type: { nin: ["completed", "canceled", "duplicate"] } } }) { nodes { identifier } }'),
    "Linear filters the sub-issues by their state's type, as the list itself is filtered");
  const read = linear([{ data: { issues: { nodes: [node("A11-24", { children: { nodes: [{ identifier: "A11-25" }] } })] } } }]);
  const fetched = await linearSource({ key: "k", fetch: read.fetch }).read("A11-24");
  assert.deepEqual(fetched?.children, ["A11-25"], "a ticket read by key carries them too");
});

test("each ticket carries its labels, each with its label group, read with the list in the same request; a label with no group has a null group", async () => {
  const { fetch, requests } = linear([{ data: { viewer: { assignedIssues: { nodes: [
    node("A11-40", { labels: { nodes: [{ name: "Fleet", parent: { name: "Goal" } }, { name: "Bug", parent: null }] } }),
    node("A11-41", { labels: { nodes: [] } }),
    node("A11-42"),
  ], pageInfo: { hasNextPage: false, endCursor: null } } } } }]);
  const [labelled, bare, unread] = await linearSource({ key: "k", fetch }).assigned();
  assert.deepEqual(labelled.labels, [{ name: "Fleet", group: "Goal" }, { name: "Bug", group: null }], "a child label names its group; a label on its own names none");
  assert.deepEqual(bare.labels, [], "a ticket with no labels has none");
  assert.deepEqual(unread.labels, [], "an answer that holds no labels reads as none");
  assert.equal(requests.length, 1, "read with the list, not one request per ticket");
  assert.ok(JSON.parse(String(requests[0].init.body)).query.includes("labels(first: 50) { nodes { name parent { name } } }"), "each label's group is its parent label");
  const read = linear([{ data: { issues: { nodes: [node("A11-40", { labels: { nodes: [{ name: "Ticket mode", parent: { name: "Goal" } }] } })] } } }]);
  const fetchedLabels = await linearSource({ key: "k", fetch: read.fetch }).read("A11-40");
  assert.deepEqual(fetchedLabels?.labels, [{ name: "Ticket mode", group: "Goal" }], "a ticket read by key carries them too");
});

test("read() finds a ticket by its team and number, returns null for a key Linear has no ticket for, and throws when Linear cannot be asked", async () => {
  const found = linear([{ data: { issues: { nodes: [node("NBF-1270")] } } }]);
  const fetchedTitle = await linearSource({ key: "k", fetch: found.fetch }).read("NBF-1270");
  assert.equal(fetchedTitle?.title, "Title NBF-1270");
  assert.deepEqual(JSON.parse(String(found.requests[0].init.body)).variables, { team: "NBF", number: 1270 });
  assert.equal(await linearSource({ key: "k", fetch: linear([{ data: { issues: { nodes: [] } } }]).fetch }).read("NBF-0"), null);
  const unasked = linear([]);
  assert.equal(await linearSource({ key: "k", fetch: unasked.fetch }).read("not a key"), null);
  assert.equal(unasked.requests.length, 0, "a string that is not a key is not sent");
  await assert.rejects(linearSource({ key: "k", fetch: linear([{ errors: [{ message: "Authentication required" }] }]).fetch }).read("NBF-1"), /Authentication required/);
});

test("a ticket carries its parent's key, and null when it has none", async () => {
  const { fetch } = linear([{ data: { issues: { nodes: [node("VE-65", { parent: { identifier: "NBF-1917" } })] } } }, { data: { issues: { nodes: [node("NBF-1917")] } } }]);
  const tracker = linearSource({ key: "k", fetch });
  const fetchedVe = await tracker.read("VE-65");
  assert.equal(fetchedVe?.parent, "NBF-1917");
  const fetchedNbf = await tracker.read("NBF-1917");
  assert.equal(fetchedNbf?.parent, null);
});

test("the Linear source reads updatedAt with a ticket and texts in one request", async () => {
  const read = linear([{ data: { issues: { nodes: [node("NBF-1", { updatedAt: "2026-10-21T09:30:00.000Z", description: "Plan this." })] } } }]);
  const ticket = await linearSource({ key: "k", fetch: read.fetch }).read("NBF-1");
  assert.equal(ticket?.updatedAt, "2026-10-21T09:30:00.000Z");
  assert.ok(queried(read.requests).query.includes("description updatedAt"), "updatedAt is asked for in the ticket's own read");
  const { fetch, requests } = linear([{ data: {
    k0: { nodes: [{ description: "Plan this.", updatedAt: "2026-10-21T09:30:00.000Z", priority: 1 }] },
    k1: { nodes: [] },
    k2: { nodes: [{ description: null, updatedAt: "2026-10-21T10:00:00.000Z", priority: 0 }] },
  } }]);
  const texts = await linearSource({ key: "k", fetch }).texts!(["NBF-1", "NBF-9999", "VE-2"]);
  assert.deepEqual([...texts], [["NBF-1", { description: "Plan this.", updatedAt: "2026-10-21T09:30:00.000Z", priority: 1 }], ["VE-2", { description: "", updatedAt: "2026-10-21T10:00:00.000Z", priority: 0 }]]);
  assert.equal(requests.length, 1, "one request for every key");
  assert.match(JSON.parse(String(requests[0].init.body)).query, /description updatedAt priority/);
});

/**
 * A page of the changed tickets' read.
 * @param keys the keys of the tickets on the page, each updated at the same time
 * @param endCursor the cursor of the next page, null on the last
 */
const changedPage = (keys: string[], endCursor: string | null) => ({ data: { issues: { nodes: keys.map((identifier) => ({ identifier, updatedAt: "2026-12-23T16:14:25.062Z" })), pageInfo: { hasNextPage: endCursor !== null, endCursor } } } });

test("HEY-288: changedSince() asks for the tickets updated at or after the time, archived ones included, and follows its pages to the end", async () => {
  const { fetch, requests } = linear([changedPage(["HEY-1"], "c1"), changedPage(["HEY-2"], null)]);
  const changed = await linearSource({ key: "k", fetch }).changedSince!(Date.parse("2026-12-23T16:00:00.000Z"));
  assert.deepEqual(changed, [{ key: "HEY-1", updatedAt: "2026-12-23T16:14:25.062Z" }, { key: "HEY-2", updatedAt: "2026-12-23T16:14:25.062Z" }]);
  const [first, second] = requests.map(({ init }) => JSON.parse(String(init.body)) as SentQuery);
  assert.match(first.query, /\$since: DateTimeOrDuration!.*includeArchived: true, filter: \{ updatedAt: \{ gte: \$since \} \}/);
  assert.deepEqual([first.variables, second.variables], [{ since: "2026-12-23T16:00:00.000Z", after: null }, { since: "2026-12-23T16:00:00.000Z", after: "c1" }]);
});

test("HEY-288: changedSince() fails as a whole when a later page does", async () => {
  const { fetch } = linear([changedPage(["HEY-1"], "c1"), { errors: [{ message: "page two refused" }] }]);
  await assert.rejects(linearSource({ key: "k", fetch }).changedSince!(0), /page two refused/);
});

/**
 * The fields every list reads, as the board has always read them, each ticket's open sub-issues since A11-76, and its labels with their groups
 * since the Pick view filters by label group. Each addition is a field of the same request, never a request of its own, and is changed here on
 * purpose: this pin is what notices a field list that grew or shrank by accident.
 */
const FIELDS = "identifier title description updatedAt url branchName priority state { name position type } team { key } project { name summary: description } assignee { id name } parent { identifier } "
  + 'children(first: 50, filter: { state: { type: { nin: ["completed", "canceled", "duplicate"] } } }) { nodes { identifier } } attachments(first: 50) { nodes { url title } } '
  + "labels(first: 50) { nodes { name parent { name } } }";

test("with no tickets.pick, the Pick view reads the key's own open tickets, the same request for the default and for a source built without the setting", async () => {
  const before = `query($after: String) { viewer { assignedIssues(first: 100, after: $after, filter: { state: { type: { nin: ["completed", "canceled", "duplicate"] } } }) {
            nodes { ${FIELDS} } pageInfo { hasNextPage endCursor } } } }`;
  for (const source of [(fetch: typeof globalThis.fetch) => linearSource({ key: "k", fetch }), (fetch: typeof globalThis.fetch) => linearSource({ key: "k", fetch, pick: "assigned" })]) await assertAsksForOwnTickets(source, before);
});

/** Checks that the Pick view's list of the `source` is asked for with the query `before`. */
async function assertAsksForOwnTickets(source: SourceAt, before: string): Promise<void> {
  const { fetch, requests } = linear([{ data: { viewer: { assignedIssues: { nodes: [node("NBF-1")], pageInfo: { hasNextPage: false, endCursor: null } } } } }]);
  const assigned = await source(fetch).assigned();
  assert.deepEqual(assigned.map((t) => t.key), ["NBF-1"]);
  assert.equal(String(requests[0].init.body), JSON.stringify({ query: before, variables: { after: null } }), "the same request, byte for byte");
}

test("A11-69: a team or a project lists every open ticket of it, whoever it is assigned to, a page at a time, with the name sent as a variable", async () => {
  for (const [pick, filter, variables] of [
    [{ team: "A11" }, "team: { key: { eq: $team } }", { team: "A11" }],
    [{ project: "Witness \"GA\"" }, "project: { name: { eq: $project } }", { project: "Witness \"GA\"" }],
  ] as const) {
    await assertListsWholeScope(pick, { filter, variables });
  }
  assert.equal(pickQuery({ team: "A11" }).text.includes(FIELDS), true, "the same fields as the key's own list");
});

/** Checks that `pick` lists both pages of its open tickets, asked with `filter` and its name sent in `variables`. */
async function assertListsWholeScope(pick: PickScope, { filter, variables }: ScopeQuery): Promise<void> {
  const { fetch, requests } = linear([
    { data: { issues: { nodes: [node("A11-1"), node("A11-2")], pageInfo: { hasNextPage: true, endCursor: "c1" } } } },
    { data: { issues: { nodes: [node("A11-3")], pageInfo: { hasNextPage: false, endCursor: null } } } },
  ]);
  const tickets = await linearSource({ key: "k", fetch, pick }).assigned();
  assert.deepEqual(tickets.map((t) => t.key), ["A11-1", "A11-2", "A11-3"]);
  const [first, second] = requests.map(({ init }) => JSON.parse(String(init.body)));
  assert.ok(first.query.includes(`issues(first: 100, after: $after, filter: { ${filter}, state: { type: { nin: ["completed", "canceled", "duplicate"] } } })`), first.query);
  assert.equal(first.query.includes("viewer"), false, "not the key's own tickets");
  assert.equal(first.query.includes("Witness"), false, "the name is never written into the query");
  assert.deepEqual([first.variables, second.variables], [{ ...variables, after: null }, { ...variables, after: "c1" }]);
}

test("people() counts each page as it arrives, so a page it cannot count ends the read before the next is asked for", async () => {
  const { fetch, requests } = linear([{ data: { issues: { nodes: [{}], pageInfo: { hasNextPage: true, endCursor: "c1" } } } }]);
  await assert.rejects(linearSource({ key: "k", fetch }).people!(), TypeError);
  assert.equal(requests.length, 1);
});

test("A11-108: me() names the key's person by id and name, or by email when Linear has no name", async () => {
  assert.deepEqual(await linearSource({ key: "k", fetch: linear([{ data: { viewer: { id: "u-1", name: "Dan Beck", email: "dan@example.com" } } }]).fetch }).me!(), { id: "u-1", name: "Dan Beck" });
  assert.deepEqual(await linearSource({ key: "k", fetch: linear([{ data: { viewer: { id: "u-1", name: "", email: "dan@example.com" } } }]).fetch }).me!(), { id: "u-1", name: "dan@example.com" });
});

test("A11-69: viewer() names the key's person by name, or by email when Linear has no name", async () => {
  assert.equal(await linearSource({ key: "k", fetch: linear([{ data: { viewer: { name: "Dan Beck", email: "dan@example.com" } } }]).fetch }).viewer!(), "Dan Beck");
  assert.equal(await linearSource({ key: "k", fetch: linear([{ data: { viewer: { name: "", email: "dan@example.com" } } }]).fetch }).viewer!(), "dan@example.com");
});

test("scopedQuery: a person's id is a variable and never in the text; Unassigned asks for tickets with no assignee; Anyone asks for every open ticket", () => {
  const person = scopedQuery("u-7");
  assert.deepEqual(person.variables, { who: "u-7" });
  assert.ok(person.text.includes("assignee: { id: { eq: $who } }") && !person.text.includes("u-7"));
  const nobody = scopedQuery("unassigned");
  assert.ok(nobody.text.includes("assignee: { null: true }"));
  assert.deepEqual(nobody.variables, {});
  const everyone = scopedQuery("anyone");
  assert.ok(!everyone.text.includes("assignee: {") && !everyone.text.includes("$who"));
  for (const query of [person, nobody, everyone]) assert.ok(query.text.includes('nin: ["completed", "canceled", "duplicate"]'), "finished tickets are never offered");
});

test("A11-559: labelled() asks for the label as a variable and for the backlog and unstarted state types, reads every page, and maps createdAt", async () => {
  const { fetch, requests } = linear([
    { data: { issues: { nodes: [node("NBF-1", { createdAt: "2026-12-01T09:00:00.000Z", labels: { nodes: [{ name: "Ticket mode", parent: null }] } })], pageInfo: { hasNextPage: true, endCursor: "c1" } } } },
    { data: { issues: { nodes: [node("NBF-2")], pageInfo: { hasNextPage: false, endCursor: null } } } },
  ]);
  const found = await linearSource({ key: "k", fetch }).labelled!("Ticket mode");
  assert.deepEqual(found.map((ticket) => [ticket.key, ticket.createdAt, ticket.labels?.map((label) => label.name)]), [["NBF-1", "2026-12-01T09:00:00.000Z", ["Ticket mode"]], ["NBF-2", undefined, []]], "createdAt is mapped when Linear gives it");
  const first = queried(requests);
  assert.deepEqual(first.variables, { after: null, label: "Ticket mode" }, "the label is a variable");
  assert.ok(first.query.includes('state: { type: { in: ["backlog", "unstarted"] } }') && first.query.includes("labels: { name: { eqIgnoreCase: $label } }") && !first.query.includes("Ticket mode"), "only tickets that have not started, and the label is not in the text");
  assert.ok(first.query.includes("createdAt") && first.query.includes("labels(first: 50)") && first.query.includes("children(first: 50"), "the labels, the open sub-issues and the creation time come in the same request");
  assert.equal(JSON.parse(String(requests[1].init.body)).variables.after, "c1", "the second page starts where the first ended");
  assert.equal(requests.length, 2, "one request for each page, none for each ticket");
});

test("A11-559: labelledQuery takes the label as a variable and filters on the backlog and unstarted state types alone", () => {
  assert.ok(labelledQuery().includes("labels: { name: { eqIgnoreCase: $label } }"), "the label is a variable, matched whatever its case");
  assert.ok(labelledQuery().includes('state: { type: { in: ["backlog", "unstarted"] } }'), "and the state filter is these two types");
  assert.ok(!labelledQuery().includes("Ticket mode"), "no label is written into the text");
});

test("scoped() reads one page of a scope with the cursor of the next, and the last page has none", async () => {
  const { fetch, requests } = linear([
    { data: { issues: { nodes: [node("NBF-1", { assignee: { id: "u-7", name: "Ana Ruiz" } })], pageInfo: { hasNextPage: true, endCursor: "c1" } } } },
    { data: { issues: { nodes: [node("NBF-2")], pageInfo: { hasNextPage: false, endCursor: null } } } },
  ]);
  const source = linearSource({ key: "k", fetch });
  const first = await source.scoped!("u-7", null);
  assert.deepEqual([first.tickets.map((t) => t.key), first.next], [["NBF-1"], "c1"]);
  const last = await source.scoped!("u-7", "c1");
  assert.deepEqual([last.tickets.map((t) => t.key), last.next], [["NBF-2"], null]);
  assert.equal(queried(requests).variables.who, "u-7");
  assert.equal(JSON.parse(String(requests[1].init.body)).variables.after, "c1");
});

test("people() counts each person's open tickets and the unassigned ones across every page, reading only the assignee", async () => {
  const { fetch, requests } = linear([
    { data: { issues: { nodes: [{ assignee: { id: "a", name: "Ana" } }, { assignee: null }, { assignee: { id: "b", name: "Ben" } }], pageInfo: { hasNextPage: true, endCursor: "c1" } } } },
    { data: { issues: { nodes: [{ assignee: { id: "a", name: "Ana" } }, { assignee: null }, { assignee: null }], pageInfo: { hasNextPage: false, endCursor: null } } } },
  ]);
  const held = await linearSource({ key: "k", fetch }).people!();
  assert.deepEqual(held, { people: [{ id: "a", name: "Ana", count: 2 }, { id: "b", name: "Ben", count: 1 }], unassigned: 3, total: 6 });
  assert.equal(requests.length, 2);
  const text = queried(requests).query;
  assert.ok(text.includes("nodes { assignee { id name } }") && !text.includes("description"), "only the assignee is read, so a page stays small");
});

test("A11-116: a ticket carries its project's summary, where its repository is written, and a read of the projects names each one's summary by key", async () => {
  const found = linear([{ data: { issues: { nodes: [node("NBF-1", { project: { name: "agent-org", summary: "github.com/a11ign/agent-org" } })] } } }]);
  const fetchedSummary = await linearSource({ key: "k", fetch: found.fetch }).read("NBF-1");
  assert.equal(fetchedSummary?.projectSummary, "github.com/a11ign/agent-org");
  const listed = linear([{ data: { viewer: { assignedIssues: { nodes: [node("NBF-2")], pageInfo: { hasNextPage: false, endCursor: null } } } } }]);
  const listedNow = await linearSource({ key: "k", fetch: listed.fetch }).assigned();
  assert.equal(listedNow[0].projectSummary, null, "a project with no summary names none");
  const read = linear([{ data: { k0: { nodes: [{ project: { summary: "github.com/a11ign/agent-org" } }] }, k1: { nodes: [{ project: null }] } } }]);
  const summaries = await linearSource({ key: "k", fetch: read.fetch }).projectSummaries!(["NBF-1", "NBF-2"]);
  assert.deepEqual([...summaries], [["NBF-1", "github.com/a11ign/agent-org"]], "a ticket with no project is left out");
});

test("a Linear project has no field called summary: its short text is `description`, asked for under the name `summary`, in every query that reads it", async () => {
  const bare = /project \{[^}]*\bsummary\b(?!:)/;
  const listing = linear([{ data: { viewer: { assignedIssues: { nodes: [node("NBF-1")], pageInfo: { hasNextPage: false, endCursor: null } } } } }]);
  await linearSource({ key: "k", fetch: listing.fetch }).assigned();
  const one = linear([{ data: { issues: { nodes: [node("NBF-1")] } } }]);
  await linearSource({ key: "k", fetch: one.fetch }).read("NBF-1");
  const summaries = linear([{ data: { k0: { nodes: [{ project: null }] } } }]);
  await linearSource({ key: "k", fetch: summaries.fetch }).projectSummaries!(["NBF-1"]);
  const team = linear([{ data: { issues: { nodes: [node("NBF-1")], pageInfo: { hasNextPage: false, endCursor: null } } } }]);
  await linearSource({ key: "k", fetch: team.fetch, pick: { team: "NBF" } }).assigned();
  const people = linear([{ data: { issues: { nodes: [node("NBF-1")], pageInfo: { hasNextPage: false, endCursor: null } } } }]);
  await linearSource({ key: "k", fetch: people.fetch }).scoped!("anyone", null);
  for (const { requests } of [listing, one, summaries, team, people]) assertNoBareSummary(requests, bare);
});

/**
 * Checks that the first query of `requests` names no field `bare` matches, and reads a project's text under its alias.
 * Linear's Project type has `description` and `content` and no `summary`: a query that names it is answered 400 and fails every ticket read.
 * @param requests the recorded calls, the first of which is the query checked
 * @param bare the pattern a project's `summary` field written bare matches
 */
function assertNoBareSummary(requests: ReturnType<typeof linear>["requests"], bare: RegExp): void {
  const text = JSON.parse(String(requests[0].init.body)).query as string;
  assert.equal(bare.test(text), false, `a bare \`summary\` field in: ${text.slice(0, 80)}`);
  assert.ok(!text.includes("project {") || text.includes("summary: description"), "a project's text is read as `summary: description`");
}

test("A11-378: projects() lists the open projects by name across every page, leaving out a completed or canceled one, and reads only the id and the name", async () => {
  const { fetch, requests } = linear([
    { data: { projects: { nodes: [{ id: "p2", name: "web", completedAt: null, canceledAt: null }, { id: "p3", name: "old", completedAt: "2026-01-01T00:00:00.000Z", canceledAt: null }], pageInfo: { hasNextPage: true, endCursor: "c1" } } } },
    { data: { projects: { nodes: [{ id: "p1", name: "api", completedAt: null, canceledAt: null }, { id: "p4", name: "gone", completedAt: null, canceledAt: "2026-02-01T00:00:00.000Z" }], pageInfo: { hasNextPage: false, endCursor: null } } } },
  ]);
  assert.deepEqual(await linearSource({ key: "k", fetch }).projects!(), [{ id: "p1", name: "api" }, { id: "p2", name: "web" }]);
  assert.equal(requests.length, 2);
  assert.ok(!queried(requests).query.includes("issues"), "a project's tickets are not read with the list of projects");
});

test("A11-378: projectPage() reads one page of a project's open tickets, the project a variable and never in the text", async () => {
  const { fetch, requests } = linear([{ data: { issues: { nodes: [node("NBF-1", { project: { name: "web", summary: null } })], pageInfo: { hasNextPage: true, endCursor: "c1" } } } }]);
  const page = await linearSource({ key: "k", fetch }).projectPage!("web \" }", null);
  assert.deepEqual([page.tickets.map((t) => t.key), page.next], [["NBF-1"], "c1"]);
  const { query, variables } = queried(requests);
  assert.equal(variables.project, "web \" }");
  assert.ok(query.includes("project: { name: { eq: $project } }") && !query.includes(String(variables.project)), "the name goes as a variable");
});

test("A11-378: search() asks Linear's search for open tickets with the words as a variable, and empty words ask nothing", async () => {
  const { fetch, requests } = linear([{ data: { searchIssues: { nodes: [node("NBF-4"), node("NBF-9")] } } }]);
  const source = linearSource({ key: "k", fetch });
  assert.deepEqual(await source.search!(" ".repeat(3)), []);
  assert.equal(requests.length, 0);
  const hits = await source.search!(" queue the ticket ");
  assert.deepEqual(hits.map((t) => t.key), ["NBF-4", "NBF-9"]);
  const { query, variables } = queried(requests);
  assert.equal(variables.term, "queue the ticket");
  assert.ok(query.includes("searchIssues(term: $term") && query.includes('state: { type: { nin: ["completed", "canceled", "duplicate"] } }'), "only open tickets are searched");
});

test("A11-378: a search for a key puts the open ticket of that key first, once, and leaves a closed one out", async () => {
  const open = linear([{ data: { searchIssues: { nodes: [node("NBF-9"), node("NBF-12")] } } }, { data: { issues: { nodes: [node("NBF-12")] } } }]);
  const nbfHits = await linearSource({ key: "k", fetch: open.fetch }).search!("nbf-12");
  assert.deepEqual(nbfHits.map((t) => t.key), ["NBF-12", "NBF-9"]);
  const closed = linear([{ data: { searchIssues: { nodes: [node("NBF-9")] } } }, { data: { issues: { nodes: [node("NBF-12", { state: { name: "Done", position: 5, type: "completed" } })] } } }]);
  const closedHits = await linearSource({ key: "k", fetch: closed.fetch }).search!("NBF-12");
  assert.deepEqual(closedHits.map((t) => t.key), ["NBF-9"]);
});

test("HEY-272: a search gives each ticket's creation time, which a repeated filing is told apart by", () => {
  assert.match(searchQuery({ closed: true }), /createdAt \} \} \}$/);
});
