// no-token: gh -- `fetch` and `security` are injected; nothing reaches Linear or the Keychain
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { tmpDir } from "../../src/lib/tmp-fixture.ts";
import type { Ticket } from "../../src/plugins/contracts/tracker.ts";
import {
  LINEAR_API, downloadName, linearSource, pickQuery, pullState, uploadLinks,
} from "./linear.ts";
import {
  FIELDS, assertAsksForOwnTickets, assertListsWholeScope, assertMovedToWorking,
  assertNotCompleted, assertNotMovedToWorking, assertNotRestored, assertStateLeftAlone, attached,
  blocked, commented, created, done, finishable, linear, moved, node, notCreated, notDone,
  planFiles, planning, queried, signed, withoutId, working,
} from "./linear.test.support.ts";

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
  assert.deepEqual((await linearSource({ key: "k", fetch: read.fetch }).read("A11-24"))?.children, ["A11-25"], "a ticket read by key carries them too");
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
  assert.deepEqual((await linearSource({ key: "k", fetch: read.fetch }).read("A11-40"))?.labels, [{ name: "Ticket mode", group: "Goal" }], "a ticket read by key carries them too");
});

test("read() finds a ticket by its team and number, returns null for a key Linear has no ticket for, and throws when Linear cannot be asked", async () => {
  const found = linear([{ data: { issues: { nodes: [node("NBF-1270")] } } }]);
  assert.equal((await linearSource({ key: "k", fetch: found.fetch }).read("NBF-1270"))?.title, "Title NBF-1270");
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
  assert.equal((await tracker.read("VE-65"))?.parent, "NBF-1917");
  assert.equal((await tracker.read("NBF-1917"))?.parent, null);
});

test("download() fetches each Linear upload the description links to, with the key, and skips one that will not load", async () => {
  const loadable = "https://uploads.linear.app/org/a/one";
  const refused = "https://uploads.linear.app/org/b/two.jpg";
  const ticket = { key: "NBF-1", description: `![one](${loadable}) text ![two](${refused}) again ${loadable} and https://example.com/not-ours.png` } as Ticket;
  assert.deepEqual(uploadLinks(ticket.description), [loadable, refused], "each upload once, in order, and only Linear's");
  const { fetch, requests } = linear([attached()], { [loadable]: { status: 200, body: "PNG", type: "image/png" }, [refused]: { status: 403 } });
  const dir = tmpDir("ticket-linear-download-");
  const paths = await linearSource({ key: "k", fetch }).download(ticket, dir);
  assert.equal(paths.length, 1);
  assert.match(paths[0], /attachment-1\.png$/);
  assert.equal(readFileSync(paths[0], "utf8"), "PNG");
  assert.ok(!existsSync(`${dir}/attachment-2.jpg`));
  assert.ok(requests.every(({ init }) => (init.headers as Record<string, string>).Authorization === "k"), "uploads are only readable with the key");
});

test("download() also fetches the uploads attached to the ticket, after the description's, and never sends the key off Linear", async () => {
  const inline = "https://uploads.linear.app/org/a/inline";
  const plan = "https://uploads.linear.app/org/b/plan";
  const pull = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/775";
  const lookalike = `https://example.com/redirect?to=${plan}`;
  const ticket = { key: "NBF-1936", description: `![shot](${inline})` } as Ticket;
  const { fetch, requests } = linear(
    [attached({ url: plan, title: "NBF-1936-0001-plan-shared-config-lint-rules.md" }, { url: inline, title: "shot" }, { url: pull, title: "feat: lint" }, { url: lookalike, title: "x.md" })],
    { [inline]: { status: 200, body: "PNG" }, [plan]: { status: 200, body: "# Plan", type: "text/markdown" } });
  const dir = tmpDir("ticket-linear-attached-");
  const paths = await linearSource({ key: "k", fetch }).download(ticket, dir);
  assert.deepEqual(paths, [`${dir}/attachment-1.png`, `${dir}/attachment-2-NBF-1936-0001-plan-shared-config-lint-rules.md`], "an upload the description links to is fetched once");
  assert.equal(readFileSync(paths[1], "utf8"), "# Plan");
  assert.deepEqual(JSON.parse(String(requests[0].init.body)).variables, { team: "NBF", number: 1936 });
  assert.deepEqual(requests.slice(1).map(({ url }) => url), [inline, plan], "a pull request link, or a link that only mentions an upload, is never fetched with the key");
});

test("a download keeps its attachment title as its name only when the title is a plain file name", () => {
  const link = "https://uploads.linear.app/org/a/file";
  assert.equal(downloadName(2, link, "NBF-1-0001-plan-x.md", "text/markdown"), "attachment-2-NBF-1-0001-plan-x.md");
  assert.equal(downloadName(2, link, "../../escape.md", "text/markdown"), "attachment-2", "a title with a folder in it names nothing");
  assert.equal(downloadName(2, link, "Screenshot", "image/png"), "attachment-2.png");
  assert.equal(downloadName(1, "https://uploads.linear.app/org/a/two.jpg", null, "image/png"), "attachment-1.jpg", "the link's own extension comes first");
});

test("pullStates() reads each linked pull request's state by URL from Linear's GitHub attachments, a draft as open, and nothing else", async () => {
  const merged = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/775";
  const draft = "https://github.com/netboxlabs/nbl-ui-netbox/pull/790";
  const { fetch, requests } = linear([{ data: {
    k0: { nodes: [{ attachments: { nodes: [
      { url: merged, sourceType: "github", metadata: { status: "merged", draft: false } },
      { url: "https://uploads.linear.app/org/a/plan", sourceType: "oauthClient", metadata: {} },
    ] } }] },
    k1: { nodes: [{ attachments: { nodes: [{ url: draft, sourceType: "github", metadata: { status: "draft", draft: true } }] } }] },
    k2: { nodes: [] },
  } }]);
  const pulls = await linearSource({ key: "k", fetch }).pullStates!(["NBF-1936", "VE-65", "NBF-9999"]);
  assert.deepEqual([...pulls], [["NBF-1936", { [merged]: "merged" }], ["VE-65", { [draft]: "open" }]]);
  assert.equal(requests.length, 1, "one request for the whole batch");
  assert.deepEqual(JSON.parse(String(requests[0].init.body)).variables, { t0: "NBF", n0: 1936, t1: "VE", n1: 65, t2: "NBF", n2: 9999 });
});

test("blockers() reads each ticket's \"blocked by\" from Linear's inverse relations of type blocks, with each blocker's state, branch and pull requests", async () => {
  const merged = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/775";
  const { fetch, requests } = linear([{ data: {
    k0: { nodes: [{ inverseRelations: { nodes: [
      { type: "blocks", issue: { identifier: "NBF-1936", branchName: "nbf-1936-libs", state: { type: "completed", name: "Done" }, attachments: { nodes: [
        { url: merged, sourceType: "github", title: "feat: libs release", metadata: { status: "merged" } },
        { url: "https://uploads.linear.app/org/a/plan", sourceType: "oauthClient", title: "plan.md", metadata: {} },
      ] } } },
      { type: "related", issue: { identifier: "VE-66", state: { type: "backlog", name: "Backlog" }, attachments: { nodes: [] } } },
      { type: "blocks", issue: { identifier: "NBF-1944", branchName: "nbf-1944-x", state: { type: "unstarted", name: "Planned" }, attachments: { nodes: [] } } },
    ] } }] },
    k1: { nodes: [{ inverseRelations: { nodes: [] } }] },
    k2: { nodes: [] },
  } }]);
  const blockers = await linearSource({ key: "k", fetch }).blockers!(["NBF-1940", "NBF-1", "NBF-9999"]);
  assert.deepEqual([...blockers], [
    ["NBF-1940", [{ key: "NBF-1936", state: "completed", status: "Done", branch: "nbf-1936-libs", pulls: { [merged]: "merged" }, titles: { [merged]: "feat: libs release" } }, { key: "NBF-1944", state: "unstarted", status: "Planned", branch: "nbf-1944-x", pulls: {} }]],
    ["NBF-1", []],
  ], "a related ticket is no blocker, and a key Linear has no ticket for is left out");
  assert.equal(requests.length, 1, "one request for the whole batch");
  assert.match(JSON.parse(String(requests[0].init.body)).query, /inverseRelations\(includeArchived: true\) \{ nodes \{ type issue \{ identifier branchName state \{ type name \}/);
});

test("A11-207: a blocker's pull request carries its attachment's title, and one whose attachment has no title, or whose link is no pull request, carries none", async () => {
  const titled = "https://github.com/a11ign/agent-org/pull/1841";
  const untitled = "https://github.com/a11ign/agent-org/pull/1843";
  const blank = "https://github.com/a11ign/agent-org/pull/1845";
  const { fetch, requests } = linear([{ data: { k0: { nodes: [{ inverseRelations: { nodes: [
    { type: "blocks", issue: { identifier: "A11-185", branchName: "a11-185", state: { type: "completed", name: "Done" }, attachments: { nodes: [
      { url: titled, sourceType: "github", title: "  feat(ticket-mode): a title  ", metadata: { status: "merged" } },
      { url: untitled, sourceType: "github", metadata: { status: "open" } },
      { url: blank, sourceType: "github", title: "  ", metadata: { status: "open" } },
      { url: "https://uploads.linear.app/org/a/plan", sourceType: "oauthClient", title: "plan.md", metadata: {} },
    ] } } },
    { type: "blocks", issue: { identifier: "A11-190", branchName: "a11-190", state: { type: "started", name: "In Progress" }, attachments: { nodes: [{ url: untitled, sourceType: "github", metadata: { status: "open" } }] } } },
  ] } }] } } }]);
  const [first, second] = (await linearSource({ key: "k", fetch }).blockers!(["A11-207"])).get("A11-207")!;
  assert.deepEqual(first.titles, { [titled]: "feat(ticket-mode): a title" });
  assert.deepEqual(first.pulls, { [titled]: "merged", [untitled]: "open", [blank]: "open" }, "every pull request is listed, titled or not");
  assert.equal("titles" in second, false, "a blocker none of whose pull requests has a title carries no titles at all");
  assert.match(JSON.parse(String(requests[0].init.body)).query, /attachments \{ nodes \{ url sourceType title metadata \}/);
});

test("a pull request is merged or closed only on Linear's word, and open otherwise", () => {
  assert.deepEqual(["merged", "closed", "draft", "open", "inReview", undefined].map(pullState), ["merged", "closed", "open", "open", "open", "open"]);
});

test("stateTypes() reads every key's state type in one aliased request by team and number, and leaves out a key Linear has no ticket for", async () => {
  const { fetch, requests } = linear([{ data: {
    k0: { nodes: [{ identifier: "NBF-1270", state: { type: "completed" } }] },
    k1: { nodes: [] },
    k2: { nodes: [{ identifier: "VE-61", state: { type: "started" } }] },
  } }]);
  const states = await linearSource({ key: "lin_api_secret", fetch }).stateTypes!(["NBF-1270", "NBF-9999", "ve-61", "not a key"]);
  assert.deepEqual([...states], [["NBF-1270", "completed"], ["ve-61", "started"]]);
  assert.equal(requests.length, 1, "one request for the whole batch");
  const sent = JSON.parse(String(requests[0].init.body));
  assert.deepEqual(sent.variables, { t0: "NBF", n0: 1270, t1: "NBF", n1: 9999, t2: "VE", n2: 61 }, "keys travel as variables, never in the query text");
  assert.equal(sent.query.includes("NBF-1270"), false);
});

test("the Linear source reads updatedAt with a ticket and texts in one request", async () => {
  const read = linear([{ data: { issues: { nodes: [node("NBF-1", { updatedAt: "2026-10-21T09:30:00.000Z", description: "Plan this." })] } } }]);
  const ticket = await linearSource({ key: "k", fetch: read.fetch }).read("NBF-1");
  assert.equal(ticket?.updatedAt, "2026-10-21T09:30:00.000Z");
  assert.ok(queried(read.requests).query.includes("description updatedAt"), "updatedAt is asked for in the ticket's own read");
  const { fetch, requests } = linear([{ data: {
    k0: { nodes: [{ description: "Plan this.", updatedAt: "2026-10-21T09:30:00.000Z" }] },
    k1: { nodes: [] },
    k2: { nodes: [{ description: null, updatedAt: "2026-10-21T10:00:00.000Z" }] },
  } }]);
  const texts = await linearSource({ key: "k", fetch }).texts!(["NBF-1", "NBF-9999", "VE-2"]);
  assert.deepEqual([...texts], [["NBF-1", { description: "Plan this.", updatedAt: "2026-10-21T09:30:00.000Z" }], ["VE-2", { description: "", updatedAt: "2026-10-21T10:00:00.000Z" }]]);
  assert.equal(requests.length, 1, "one request for every key");
  assert.match(JSON.parse(String(requests[0].init.body)).query, /description updatedAt/);
});

test("detachPlan() deletes the uploads titled as asked, leaves every other attachment, and repeats without error", async () => {
  const links = { url: "https://github.com/a11ign/x/pull/3", title: "a pull request" };
  const upload = (id: string, title: string) => ({ id, url: `https://uploads.linear.app/org/${id}`, title });
  const listing = () => ({ data: { issues: { nodes: [{ attachments: { nodes: [upload("a1", "NBF-1-0001-plan-fit.md"), upload("a2", "notes.md"), { id: "a3", ...links }, upload("a4", "NBF-1-adr-0001-zoom.md")] } }] } } });
  const { fetch, requests } = linear([listing(), { data: { attachmentDelete: { success: true } } }, { data: { attachmentDelete: { success: true } } }, { data: { issues: { nodes: [{ attachments: { nodes: [upload("a2", "notes.md"), { id: "a3", ...links }] } }] } } }]);
  const source = linearSource({ key: "k", fetch });
  await source.detachPlan!("NBF-1", ["NBF-1-0001-plan-fit.md", "NBF-1-adr-0001-zoom.md", "NBF-1-not-there.md"]);
  const deleted = requests.slice(1).map(({ init }) => JSON.parse(String(init.body)));
  assert.deepEqual(deleted.map(({ variables }) => variables.id), ["a1", "a4"], "only the plan's two uploads are deleted: not notes.md, and not the pull request link");
  assert.match(deleted[0].query, /attachmentDelete/);
  await source.detachPlan!("NBF-1", ["NBF-1-0001-plan-fit.md"]);
  assert.equal(requests.length, 4, "a repeat finds nothing under the title, so it deletes nothing");
});

test("attachPlan() uploads each file to the address Linear signs, without the key, attaches it under its own name, and moves an unstarted ticket to the planner's state", async () => {
  const files = planFiles();
  const { fetch, requests } = linear([planning("backlog"), signed(1), done, signed(2), done, done], {
    "https://storage.example/upload-1?sig=1": { status: 200 }, "https://storage.example/upload-2?sig=1": { status: 200 },
  });
  await linearSource({ key: "lin_api_secret", fetch }).attachPlan!("NBF-1", files, "Planned");
  const puts = requests.filter((r) => r.init.method === "PUT");
  assert.deepEqual(puts.map((r) => r.url), ["https://storage.example/upload-1?sig=1", "https://storage.example/upload-2?sig=1"]);
  for (const headers of puts.map((put) => put.init.headers as Record<string, string>)) {
    assert.equal(headers.Authorization, undefined, "the key never goes to the storage address");
    assert.equal(headers["x-goog-content-length-range"], "1,100", "the headers Linear signed are sent as they are");
  }
  const bodies = requests.filter((r) => r.url === LINEAR_API).map((r) => JSON.parse(String(r.init.body)));
  assert.deepEqual(bodies.filter((b) => /attachmentCreate/.test(b.query)).map((b) => [b.variables.issueId, b.variables.title, b.variables.url]), [
    ["uuid-1", "NBF-1-0001-plan-fit-to-view.md", "https://uploads.linear.app/org/asset-1"],
    ["uuid-1", "NBF-1-adr-0001-zoom-anchor.md", "https://uploads.linear.app/org/asset-2"],
  ]);
  assert.deepEqual(bodies.filter((b) => /issueUpdate/.test(b.query)).map((b) => b.variables), [{ id: "uuid-1", stateId: "s-planned" }]);
});

test("attachPlan() attaches nothing twice, so a cut-off attempt can be repeated", async () => {
  const files = planFiles();
  const { fetch, requests } = linear([planning("backlog", { url: "https://uploads.linear.app/org/asset-1", title: "NBF-1-0001-plan-fit-to-view.md" }), signed(2), done, done], {
    "https://storage.example/upload-2?sig=1": { status: 200 },
  });
  await linearSource({ key: "k", fetch }).attachPlan!("NBF-1", files, "Planned");
  const titles = requests.filter((r) => r.url === LINEAR_API).map((r) => JSON.parse(String(r.init.body))).filter((b) => /attachmentCreate/.test(b.query)).map((b) => b.variables.title);
  assert.deepEqual(titles, ["NBF-1-adr-0001-zoom-anchor.md"]);
});

test("attachPlan() leaves a started ticket's state alone, and any state when the planner names none", async () => {
  for (const [type, state] of [["started", "Planned"], ["backlog", null]] as const) await assertStateLeftAlone(type, state);
});

test("attachPlan() says so when the storage refuses an upload, and attaches nothing for it", async () => {
  const [plan] = planFiles();
  const { fetch, requests } = linear([planning("backlog"), signed(1)], { "https://storage.example/upload-1?sig=1": { status: 403 } });
  await assert.rejects(linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], "Planned"), /the upload of NBF-1-0001-plan-fit-to-view\.md was refused \(403\)/);
  assert.equal(requests.some((r) => /attachmentCreate/.test(String(r.init.body ?? ""))), false);
});

test("attachPlan() rejects with the status Linear answered with, as data on the error, and the message as it was (A11-216)", async () => {
  const [plan] = planFiles();
  const unavailable = (async () => new Response("<html>upstream</html>", { status: 503 })) as unknown as typeof globalThis.fetch;
  const answered = await linearSource({ key: "k", fetch: unavailable }).attachPlan!("NBF-1", [plan], "Planned").catch((err: unknown) => err);
  assert.equal((answered as { status?: unknown }).status, 503);
  assert.equal((answered as Error).message, "Linear answered 503: no JSON");
  const { fetch } = linear([planning("backlog"), signed(1)], { "https://storage.example/upload-1?sig=1": { status: 403 } });
  const refused = await linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], "Planned").catch((err: unknown) => err);
  assert.equal((refused as { status?: unknown }).status, 403);
  assert.equal((refused as Error).message, "the upload of NBF-1-0001-plan-fit-to-view.md was refused (403)");
});

test("attachPlan() still attaches the plan when the ticket's team has no state of the planner's name, leaves the state alone and says so", async () => {
  const [plan] = planFiles();
  const { fetch, requests } = linear([planning("backlog"), signed(1), done], { "https://storage.example/upload-1?sig=1": { status: 200 } });
  const note = await linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], "Todo");
  assert.equal(note, "NBF-1's team has no state named Todo, so it stays in Backlog");
  assert.ok(requests.some((r) => /attachmentCreate/.test(String(r.init.body ?? ""))), "the plan is attached");
  assert.equal(requests.some((r) => /issueUpdate/.test(String(r.init.body ?? ""))), false);
});

test("attachPlan() says nothing when it did all it was asked", async () => {
  const [plan] = planFiles();
  const { fetch } = linear([planning("backlog"), signed(1), done, done], { "https://storage.example/upload-1?sig=1": { status: 200 } });
  assert.equal(await linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], "Planned"), null);
});

test("moveToWorkingState() moves a ticket not yet started, a planned one included, to the working state, and says what it moved from", async () => {
  for (const [type, name] of [["unstarted", "Planned"], ["backlog", "Backlog"], ["triage", "Triage"]]) await assertMovedToWorking(type, name);
});

test("moveToWorkingState() leaves a ticket already started or finished where it is, and records no move", async () => {
  for (const [type, name] of [["started", "In Review"], ["completed", "Done"]]) await assertNotMovedToWorking(type, name);
});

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

test("an attachment Linear answers with success false is a refusal, not an attached plan", async () => {
  const [plan] = planFiles();
  const { fetch } = linear([planning("backlog"), signed(1), notDone], { "https://storage.example/upload-1?sig=1": { status: 200 } });
  await assert.rejects(linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], "Planned"), /Linear did not attach NBF-1-0001-plan-fit-to-view\.md/);
});

test("addBlockers() records each blocker Linear does not have yet as blocking the ticket, on the blocker, with the blocked ticket as the related one", async () => {
  const { fetch, requests } = linear([blocked("NBF-1"), { data: { k0: { nodes: [{ id: "uuid-2" }] }, k1: { nodes: [{ id: "uuid-3" }] } } }, created, created]);
  await linearSource({ key: "k", fetch }).addBlockers!("NBF-4", ["NBF-1", "NBF-2", "NBF-3", "NBF-2"]);
  const bodies = requests.map((r) => JSON.parse(String(r.init.body)));
  assert.match(bodies[0].query, /inverseRelations\(includeArchived: true\) \{ nodes \{ type issue \{ identifier \} \} \}/, "it reads what Linear has first, archived blockers included");
  assert.deepEqual(bodies[1].variables, { t0: "NBF", n0: 2, t1: "NBF", n1: 3 }, "a related ticket is no blocker, so NBF-3 is still recorded, and NBF-1 already is");
  const made = bodies.filter((b) => /issueRelationCreate/.test(b.query));
  assert.match(made[0].query, /issueRelationCreate\(input: \{ issueId: \$issueId, relatedIssueId: \$relatedIssueId, type: blocks \}\) \{ success \}/);
  assert.deepEqual(made.map((b) => b.variables), [{ issueId: "uuid-2", relatedIssueId: "uuid-blocked" }, { issueId: "uuid-3", relatedIssueId: "uuid-blocked" }]);
});

test("addBlockers() makes nothing when Linear has every relation already, so a cut-off attempt can be repeated", async () => {
  const { fetch, requests } = linear([blocked("NBF-1", "NBF-2")]);
  await linearSource({ key: "k", fetch }).addBlockers!("NBF-4", ["NBF-1", "NBF-2"]);
  assert.equal(requests.length, 1, "only read");
});

test("addBlockers() is refused when Linear answers success false, and when it has no ticket by either key", async () => {
  await assert.rejects(linearSource({ key: "k", fetch: linear([blocked(), { data: { k0: { nodes: [{ id: "uuid-2" }] } } }, notCreated]).fetch }).addBlockers!("NBF-4", ["NBF-2"]),
    /Linear did not record that NBF-2 blocks NBF-4/);
  await assert.rejects(linearSource({ key: "k", fetch: linear([{ data: { issues: { nodes: [] } } }]).fetch }).addBlockers!("NBF-404", ["NBF-2"]), /Linear matched no ticket for NBF-404 \(filter: team key NBF, number 404, archived tickets included\)/);
  await assert.rejects(linearSource({ key: "k", fetch: linear([blocked(), { data: { k0: { nodes: [] } } }]).fetch }).addBlockers!("NBF-4", ["NBF-404"]), /Linear matched no ticket for NBF-404 \(filter: team key NBF, number 404, archived tickets included\)/);
});

test("with no tickets.pick, the Pick view reads the key's own open tickets, the same request for the default and for a source built without the setting", async () => {
  const before = `query($after: String) { viewer { assignedIssues(first: 100, after: $after, filter: { state: { type: { nin: ["completed", "canceled", "duplicate"] } } }) {
            nodes { ${FIELDS} } pageInfo { hasNextPage endCursor } } } }`;
  for (const source of [(fetch: typeof globalThis.fetch) => linearSource({ key: "k", fetch }), (fetch: typeof globalThis.fetch) => linearSource({ key: "k", fetch, pick: "assigned" })]) await assertAsksForOwnTickets(source, before);
});

test("A11-69: a team or a project lists every open ticket of it, whoever it is assigned to, a page at a time, with the name sent as a variable", async () => {
  for (const [pick, filter, variables] of [
    [{ team: "A11" }, "team: { key: { eq: $team } }", { team: "A11" }],
    [{ project: "Witness \"GA\"" }, "project: { name: { eq: $project } }", { project: "Witness \"GA\"" }],
  ] as const) {
    await assertListsWholeScope(pick, { filter, variables });
  }
  assert.equal(pickQuery({ team: "A11" }).text.includes(FIELDS), true, "the same fields as the key's own list");
});

test("detachPlan() removes a plan's upload as it comes to it, so one attachment Linear sends malformed does not keep the ones before it", async () => {
  const attachments = [{ id: "a-1", url: "https://uploads.linear.app/org/asset-1", title: "plan.md" }, { id: "a-2", url: null, title: "plan.md" }];
  const { fetch, requests } = linear([{ data: { issues: { nodes: [{ attachments: { nodes: attachments } }] } } }, { data: { attachmentDelete: { success: true } } }]);
  await assert.rejects(linearSource({ key: "k", fetch }).detachPlan!("NBF-1", ["plan.md"]), TypeError);
  assert.equal(requests.filter((r) => /attachmentDelete/.test(String(r.init.body))).length, 1);
});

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

test("A11-92: complete() says so, and moves and posts nothing, when its team has no completed state", async () => {
  const { fetch, requests } = linear([finishable("started", "In Progress", [])]);
  assert.equal(await linearSource({ key: "k", fetch }).complete!("NBF-1", "c"), "NBF-1's team has no completed state, so it stays in In Progress");
  assert.equal(requests.length, 1);
});

