// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `fetch` and `security` are injected; nothing reaches Linear or the Keychain
/**
 * The Linear source's reads of what a ticket links to (its uploads, pull requests, blockers and state types), and addBlockers, which records blockers.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import type { Ticket } from "../../../src/plugins/contracts/tracker.ts";
import { downloadName, linearSource, pullState, uploadLinks } from "../linear.ts";
import { attached, linear, blocked, created, notCreated } from "./linear-fixture.ts";

test("download() fetches each Linear upload the description links to, with the key, and skips one that will not load", async () => {
  const loadable = "https://uploads.linear.app/org/a/one";
  const refused = "https://uploads.linear.app/org/b/two.jpg";
  const ticket = { key: "NBF-1", description: `![one](${loadable}) text ![two](${refused}) again ${loadable} and https://example.com/not-ours.png` } as Ticket;
  assert.deepEqual(uploadLinks(ticket.description), [loadable, refused], "each upload once, in order, and only Linear's");
  const { fetch, requests } = linear([attached()], { [loadable]: { status: 200, body: "PNG", type: "image/png" }, [refused]: { status: 403 } });
  const directory = temporaryDirectory("ticket-linear-download-");
  const paths = await linearSource({ key: "k", fetch }).download(ticket, directory);
  assert.equal(paths.length, 1);
  assert.match(paths[0], /attachment-1\.png$/);
  assert.equal(readFileSync(paths[0], "utf8"), "PNG");
  assert.ok(!existsSync(`${directory}/attachment-2.jpg`));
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
  const directory = temporaryDirectory("ticket-linear-attached-");
  const paths = await linearSource({ key: "k", fetch }).download(ticket, directory);
  assert.deepEqual(paths, [`${directory}/attachment-1.png`, `${directory}/attachment-2-NBF-1936-0001-plan-shared-config-lint-rules.md`], "an upload the description links to is fetched once");
  assert.equal(readFileSync(paths[1], "utf8"), "# Plan");
  assert.deepEqual(JSON.parse(String(requests[0].init.body)).variables, { team: "NBF", number: 1936 });
  assert.deepEqual(requests.slice(1).map(({ url }) => url), [inline, plan], "a pull request link, or a link that only mentions an upload, is never fetched with the key");
});

test("a download keeps its attachment title as its name only when the title is a plain file name", () => {
  const link = "https://uploads.linear.app/org/a/file";
  assert.equal(downloadName({ position: 2, url: link, title: "NBF-1-0001-plan-x.md" }, "text/markdown"), "attachment-2-NBF-1-0001-plan-x.md");
  assert.equal(downloadName({ position: 2, url: link, title: "../../escape.md" }, "text/markdown"), "attachment-2", "a title with a folder in it names nothing");
  assert.equal(downloadName({ position: 2, url: link, title: "Screenshot" }, "image/png"), "attachment-2.png");
  assert.equal(downloadName({ position: 1, url: "https://uploads.linear.app/org/a/two.jpg", title: null }, "image/png"), "attachment-1.jpg", "the link's own extension comes first");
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
  const blockersByTicket = await linearSource({ key: "k", fetch }).blockers!(["A11-207"]);
  const [first, second] = blockersByTicket.get("A11-207")!;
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
  const refused = linear([blocked(), { data: { k0: { nodes: [{ id: "uuid-2" }] } } }, notCreated]);
  await assert.rejects(linearSource({ key: "k", fetch: refused.fetch }).addBlockers!("NBF-4", ["NBF-2"]),
    /Linear did not record that NBF-2 blocks NBF-4/);
  await assert.rejects(linearSource({ key: "k", fetch: linear([{ data: { issues: { nodes: [] } } }]).fetch }).addBlockers!("NBF-404", ["NBF-2"]), /Linear matched no ticket for NBF-404 \(filter: team key NBF, number 404, archived tickets included\)/);
  const blockedOnly = linear([blocked(), { data: { k0: { nodes: [] } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: blockedOnly.fetch }).addBlockers!("NBF-4", ["NBF-404"]), /Linear matched no ticket for NBF-404 \(filter: team key NBF, number 404, archived tickets included\)/);
});
