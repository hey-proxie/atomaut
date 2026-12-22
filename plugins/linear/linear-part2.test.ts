/**
 * Split out of `plugins/linear/linear.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { freshFetchWith } from "../../src/fresh-fetch.ts";
import { tmpDir } from "../../src/lib/tmp-fixture.ts";
import type { Ticket } from "../../src/plugins/contracts/tracker.ts";
import { createCallLedger } from "../../src/ticket-mode/call-outcomes.ts";
import { RETRY_WAITS_MS } from "../../src/ticket-mode/outside-client.ts";
import { LINEAR_API, completionOf, labelledQuery, linearSource, scopedQuery } from "./linear.ts";

import {
  FOUND, GITHUB_BOT, HELD, assertNoBareSummary, assertTriedAgain, attached, boardSource,
  claimComment, claimed, commentPage, commented, completedWith, done, dropping, finishable,
  linear, linearComment, move, moved, node, notDone, queried, sleeping, staleSocket, withoutId,
} from "./linear.test.support.ts";

test("A11-92: complete() is refused when Linear answers success false to the move or to the comment", async () => {
  const refusedMove = linear([finishable("started", "In Progress"), { data: { issueUpdate: { success: false } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: refusedMove.fetch }).complete!("NBF-1", "c"), /Linear did not move NBF-1 to Done/);
  const refusedComment = linear([finishable("started", "In Progress"), moved, { data: { commentCreate: { success: false } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: refusedComment.fetch }).complete!("NBF-1", "c"), /Linear did not post a comment on NBF-1/);
});

test("A11-173: comment() posts the body through commentCreate on the ticket's id, in whatever state the ticket is in, and moves nothing", async () => {
  const { fetch, requests } = linear([{ data: { issues: { nodes: [{ id: "uuid-1" }] } } }, commented]);
  await linearSource({ key: "k", fetch }).comment!("NBF-1", "After-merge checks for NBF-1");
  const bodies = requests.map((r) => JSON.parse(String(r.init.body)));
  assert.equal(requests.length, 2, "one read of the ticket, one comment");
  assert.deepEqual(withoutId(bodies[1].variables), { issueId: "uuid-1", body: "After-merge checks for NBF-1" });
  assert.match(bodies[1].query, /commentCreate/);
});

test("A11-360: a ticket is found by its key whether or not Linear has archived it, by comment() and by a batch read", async () => {
  // Linear leaves an archived ticket out of `issues` unless the query asks for it, and a ticket that is closed is archived after a while (A11-209 was, on 2026-10-25).
  const posted = linear([{ data: { issues: { nodes: [{ id: "uuid-209" }] } } }, { data: { commentCreate: { success: true } } }]);
  await linearSource({ key: "k", fetch: posted.fetch }).comment!("A11-209", "c");
  assert.match(JSON.parse(String(posted.requests[0].init.body)).query, /issues\(first: 1, includeArchived: true, filter: /, "the lookup by team and number asks for archived tickets");
  const batch = linear([{ data: { k0: { nodes: [] } } }]);
  await linearSource({ key: "k", fetch: batch.fetch }).stateTypes!(["A11-209"]);
  assert.match(JSON.parse(String(batch.requests[0].init.body)).query, /k0: issues\(first: 1, includeArchived: true, filter: /, "the batch read asks for them too");
});

test("A11-360: a lookup that matches nothing names the filter it asked with, and does not say the ticket does not exist", async () => {
  const none = linear([{ data: { issues: { nodes: [] } } }]);
  const err = await linearSource({ key: "k", fetch: none.fetch }).comment!("a11-9", "c").catch((e: Error) => e);
  assert.equal((err as Error).message, "Linear matched no ticket for a11-9 (filter: team key A11, number 9, archived tickets included)");
  assert.doesNotMatch((err as Error).message, /has no ticket/);
});

test("A11-173: comment() is refused when Linear matches no ticket by that key, or answers success false", async () => {
  const none = linear([{ data: { issues: { nodes: [] } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: none.fetch }).comment!("NBF-9", "c"), /Linear matched no ticket for NBF-9 \(filter: team key NBF, number 9, archived tickets included\)/);
  const refused = linear([{ data: { issues: { nodes: [{ id: "uuid-1" }] } } }, { data: { commentCreate: { success: false } } }]);
  await assert.rejects(boardSource(refused.fetch).comment!("NBF-1", "c"), /Linear did not post a comment on NBF-1/);
});

test("A11-91: updateTicketText() writes only the title and description it is given, to the ticket's id", async () => {
  const { fetch, requests } = linear([{ data: { issues: { nodes: [{ id: "uuid-1" }] } } }, moved]);
  await linearSource({ key: "k", fetch }).updateTicketText!("NBF-1", { title: "New title" });
  const bodies = requests.map((r) => JSON.parse(String(r.init.body)));
  assert.deepEqual(bodies[1].variables, { id: "uuid-1", input: { title: "New title" } }, "the title alone, not the description");
  assert.match(bodies[1].query, /issueUpdate/);
  const described = linear([{ data: { issues: { nodes: [{ id: "uuid-1" }] } } }, moved]);
  await linearSource({ key: "k", fetch: described.fetch }).updateTicketText!("NBF-1", { description: "New text" });
  assert.deepEqual(JSON.parse(String(described.requests[1].init.body)).variables, { id: "uuid-1", input: { description: "New text" } }, "the description alone");
});

test("A11-91: updateTicketText() is refused when Linear has no ticket by that key, or answers success false", async () => {
  const missing = linear([{ data: { issues: { nodes: [] } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: missing.fetch }).updateTicketText!("NBF-1", { title: "t" }), /Linear matched no ticket for NBF-1 \(filter: team key NBF, number 1, archived tickets included\)/);
  const refused = linear([{ data: { issues: { nodes: [{ id: "uuid-1" }] } } }, { data: { issueUpdate: { success: false } } }]);
  await assert.rejects(boardSource(refused.fetch).updateTicketText!("NBF-1", { title: "t" }), /did not update the text of NBF-1/);
});

test("A11-92: Linear's own pull request words are the keywords a source hands the brief and pr:open", () => {
  const { closing, nonClosing } = linearSource({ key: "k", fetch: linear([]).fetch }).keywords!;
  assert.deepEqual([closing, nonClosing], ["Closes", "Refs"]);
});

test("A11-178: the closing words are Linear's twenty magic words, close, fix, resolve, complete and implement, each in its -s, -d or -ed, and -ing forms", () => {
  const words = linearSource({ key: "k", fetch: linear([]).fetch }).keywords?.closingWords;
  assert.deepEqual([...(words ?? [])].sort(), [
    "close", "closed", "closes", "closing", "complete", "completed", "completes", "completing", "fix", "fixed", "fixes", "fixing",
    "implement", "implemented", "implementing", "implements", "resolve", "resolved", "resolves", "resolving",
  ]);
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

test("A11-178: undoAutomaticCompletion() says so and moves nothing when the history names nobody, or not the state the ticket left, or the team no longer has it", async () => {
  const names = async (moves: unknown[]) => linearSource({ key: "k", fetch: linear([completedWith(moves)]).fetch }).undoAutomaticCompletion!("NBF-1", "put back");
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
  await assert.rejects(linearSource({ key: "k", fetch: linear([completedWith(integration), notDone]).fetch }).undoAutomaticCompletion!("NBF-1", "c"), /Linear did not move NBF-1 to In Progress/);
  await assert.rejects(linearSource({ key: "k", fetch: linear([completedWith(integration), done, { data: { commentCreate: { success: false } } }]).fetch }).undoAutomaticCompletion!("NBF-1", "c"),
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
  assert.equal((await linearSource({ key: "k", fetch: found.fetch }).read("NBF-1"))?.projectSummary, "github.com/a11ign/agent-org");
  const listed = linear([{ data: { viewer: { assignedIssues: { nodes: [node("NBF-2")], pageInfo: { hasNextPage: false, endCursor: null } } } } }]);
  assert.equal((await linearSource({ key: "k", fetch: listed.fetch }).assigned())[0].projectSummary, null, "a project with no summary names none");
  const read = linear([{ data: { k0: { nodes: [{ project: { summary: "github.com/a11ign/agent-org" } }] }, k1: { nodes: [{ project: null }] } } }]);
  const summaries = await linearSource({ key: "k", fetch: read.fetch }).projectSummaries!(["NBF-1", "NBF-2"]);
  assert.deepEqual([...summaries], [["NBF-1", "github.com/a11ign/agent-org"]], "a ticket with no project is left out");
});

test("a Linear project has no field called summary: its short text is `description`, asked for under the name `summary`, in every query that reads it", async () => {
  // Linear's GraphQL Project type has `description`, `content` and no `summary` (the Linear MCP's name for it); a query that names `summary` is answered 400 and fails every ticket read.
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

test("A11-168: claim() posts `atomaut: claimed by <claimant>` on the ticket when it carries no claim, and reads only the comments that start with those words", async () => {
  const { fetch, requests } = linear([claimed("uuid-1"), commented]);
  await linearSource({ key: "k", fetch }).claim!("NBF-1", "laptop.ab12cd34");
  const bodies = requests.map((r) => JSON.parse(String(r.init.body)));
  assert.match(bodies[0].query, /comments\(first: 50, filter: \{ body: \{ startsWith: "atomaut: claimed by " \} \}\)/);
  assert.deepEqual(withoutId(bodies[1].variables), { issueId: "uuid-1", body: "atomaut: claimed by laptop.ab12cd34" });
  assert.match(bodies[1].query, /commentCreate/);
});

test("A11-168: claim() writes nothing when the latest claim already names the claimant, so nine steps of one ticket make one comment", async () => {
  const { fetch, requests } = linear([claimed("uuid-1", claimComment("laptop.ab12cd34", "2026-10-21T10:00:00Z"))]);
  await linearSource({ key: "k", fetch }).claim!("NBF-1", "laptop.ab12cd34");
  assert.equal(requests.length, 1, "only the read");
});

test("A11-168: claim() writes again when the latest claim names someone else, even if this claimant held the ticket before, and the latest is found by time, not by the order Linear lists", async () => {
  const comments = [claimComment("desk.11111111", "2026-10-21T12:00:00Z"), claimComment("laptop.ab12cd34", "2026-10-21T10:00:00Z")];
  const { fetch, requests } = linear([claimed("uuid-1", ...comments), commented]);
  await linearSource({ key: "k", fetch }).claim!("NBF-1", "laptop.ab12cd34");
  assert.equal(requests.length, 2, "the other instance's claim is the latest, so this claimant claims again");
});

test("A11-168: claim() is refused when Linear has no ticket by that key, or answers success false", async () => {
  await assert.rejects(linearSource({ key: "k", fetch: linear([{ data: { issues: { nodes: [] } } }]).fetch }).claim!("NBF-1", "c.1"), /Linear matched no ticket for NBF-1 \(filter: team key NBF, number 1, archived tickets included\)/);
  await assert.rejects(linearSource({ key: "k", fetch: linear([claimed("uuid-1"), { data: { commentCreate: { success: false } } }]).fetch }).claim!("NBF-1", "c.1"), /Linear did not post a comment on NBF-1/);
});

test("A11-168: claims() answers the claimant of each key's latest claim in one aliased request, and leaves out a key with no claim, a missing ticket and a comment that names no claimant", async () => {
  const empty = { data: { k0: { nodes: [{ comments: { nodes: [] } }] }, k1: { nodes: [] }, k2: { nodes: [{ comments: { nodes: [{ body: "atomaut: claimed by ", createdAt: "2026-10-21T10:00:00Z" }] } }] },
    k3: { nodes: [{ comments: { nodes: [claimComment("old.1", "2026-10-20T10:00:00Z"), claimComment("new.2", "2026-10-21T10:00:00Z")] } }] } } };
  const { fetch, requests } = linear([empty]);
  const found = await linearSource({ key: "k", fetch }).claims!(["NBF-1", "NBF-404", "NBF-3", "NBF-4"]);
  assert.deepEqual([...found], [["NBF-4", "new.2"]]);
  assert.equal(requests.length, 1);
});

test("A11-359: a call that fails with fetch failed is tried again on a new connection after a short wait, and the answer of the retry is the call's", async () => {
  const { fetch, calls } = dropping(1, staleSocket(), FOUND);
  const { waits, sleep } = sleeping();
  assert.equal((await boardSource(fetch, { sleep }).read("NBF-1"))?.title, "Title NBF-1");
  assert.equal(calls.length, 2);
  assert.deepEqual(waits, [RETRY_WAITS_MS[0]]);
  assert.equal(calls[1].get("authorization"), "k", "the retry sends the key as the first call did");
});

test("A11-359: a call is made up to three times more, each after a longer wait, and the last failure is the caller's", async () => {
  const third = dropping(3, staleSocket(), FOUND);
  const waited = sleeping();
  assert.equal((await boardSource(third.fetch, { sleep: waited.sleep }).read("NBF-1"))?.title, "Title NBF-1", "three failures and then an answer: the fourth call succeeds");
  assert.equal(third.calls.length, 4);
  assert.deepEqual(waited.waits, [200, 800, 2000], "the waits grow");
  const fourth = dropping(4, staleSocket(), FOUND);
  await assert.rejects(boardSource(fourth.fetch).read("NBF-1"), /fetch failed/);
  assert.equal(fourth.calls.length, 4, "never a fifth");
});

test("A11-359: a call whose connection never answers is dropped after its time and tried again, so a dead socket cannot hold the caller", async () => {
  let calls = 0;
  const fetch = (async (_url: string, init: RequestInit = {}) => {
    calls += 1;
    // The first connection accepted the request and went silent: it neither answers nor resets, and ignores the abort.
    if (calls === 1) return new Promise<Response>(() => undefined);
    void init;
    return new Response(JSON.stringify(FOUND), { status: 200 });
  }) as typeof globalThis.fetch;
  const found = await boardSource(fetch, { attemptMs: 20 }).read("NBF-1");
  assert.equal(found?.title, "Title NBF-1");
  assert.equal(calls, 2);
});

test("A11-359: Linear's 429 and 5xx answers are tried again, and a 4xx and an error in a 200 are not", async () => {
  for (const status of [429, 500, 502, 503]) await assertTriedAgain(status);
  let calls = 0;
  const unauthorised = (async () => { calls += 1; return new Response(JSON.stringify({ errors: [{ message: "Authentication required" }] }), { status: 401 }); }) as unknown as typeof globalThis.fetch;
  await assert.rejects(boardSource(unauthorised).read("NBF-1"), /Authentication required/);
  assert.equal(calls, 1);
  const stuck = (async () => { calls += 1; return new Response("down", { status: 503 }); }) as unknown as typeof globalThis.fetch;
  await assert.rejects(boardSource(stuck).read("NBF-1"), /Linear answered 503/);
  assert.equal(calls, 5, "a 503 that goes on is the caller's after four calls");
});

test("A11-345: an error that is not fetch failed is not sent again", async () => {
  const { fetch, calls } = dropping(1, new RangeError("bad"), FOUND);
  const dir = tmpDir("linear-calls-");
  await assert.rejects(boardSource(fetch, { stateDir: dir }).read("NBF-1"), /bad/);
  assert.equal(calls.length, 1);
  assert.equal(existsSync(join(dir, "linear-calls.json")), false, "an error of this process, before Linear was asked, is not an attempt doctor's rate counts");
  const refused = dropping(0, null, { errors: [{ message: "Authentication required" }] });
  await assert.rejects(boardSource(refused.fetch).read("NBF-1"), /Authentication required/);
  assert.equal(refused.calls.length, 1, "an answer from Linear, even a refusal, is not a dropped connection");
});

test("A11-359: a mutation is tried again too: a comment whose connection dropped is posted on the next one", async () => {
  const sent: string[] = [];
  let dropped = false;
  const fetch = (async (_url: string, init: RequestInit = {}) => {
    const { query } = JSON.parse(String(init.body)) as { query: string };
    sent.push(query.trim().split("(")[0]);
    if (query.trim().startsWith("mutation")) {
      if (!dropped) { dropped = true; throw staleSocket(); }
      return new Response(JSON.stringify({ data: { commentCreate: { success: true } } }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: { issues: { nodes: [{ id: "id-1" }] } } }), { status: 200 });
  }) as typeof globalThis.fetch;
  await boardSource(fetch).comment!("NBF-1", "hello");
  assert.equal(sent.filter((each) => each === "mutation").length, 2, "the mutation was sent again after it failed");
});

test("A11-359: every attempt is counted, a failed one is logged with the rate, and the count is written for doctor", async () => {
  const dir = tmpDir("linear-calls-");
  const lines: string[] = [];
  const { fetch } = dropping(2, staleSocket(), FOUND);
  let clock = 0;
  await boardSource(fetch, { stateDir: dir, log: (line) => lines.push(line), now: () => (clock += 2_000) }).read("NBF-1");
  const retries = lines.filter((line) => line.includes("a call failed"));
  assert.equal(retries.length, 2, "one retry line for each failed attempt");
  assert.match(retries[0], /^Linear: a call failed \(UND_ERR_SOCKET\), trying again on a new connection in 200 ms; 1 of 1 calls failed in the last hour \(100\.0%\)$/);
  assert.match(retries[1], /in 800 ms; 2 of 2 calls failed/);
  const written = JSON.parse(readFileSync(join(dir, "linear-calls.json"), "utf8")) as { calls: number; failures: number };
  assert.deepEqual([written.calls, written.failures], [2, 2], "a failure is written at once, so the file holds the two that failed and not the call that then succeeded");
});

test("A11-436: a source made without the board's client makes each call once, as onboard's key check does", async () => {
  const { fetch, calls } = dropping(1, staleSocket(), FOUND);
  await assert.rejects(linearSource({ key: "k", fetch }).read("NBF-1"), /fetch failed/);
  assert.equal(calls.length, 1);
});

test("A11-345: a call whose four attempts all fail while the host has no network is one failed call in the board's tracker figure, not four", async () => {
  const ledger = createCallLedger(() => 1_000);
  const down = (async () => { throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }) }); }) as typeof globalThis.fetch;
  const up = (async () => new Response(JSON.stringify(FOUND), { status: 200 })) as typeof globalThis.fetch;
  for (let call = 0; call < 170; call += 1) await boardSource(up, { ledger }).read("NBF-1");
  await assert.rejects(boardSource(down, { ledger }).read("NBF-1"), /fetch failed/);
  assert.deepEqual(ledger.figures().linear, { calls: 171, failures: 1, failuresPer100: 0.6 }, "170 answered and one failed: under the 1% the reliability watch holds");
});

test("A11-345, fifth reopen: a call that fails once on a stale connection and is answered on its retry is no failed call in the board's tracker figure", async () => {
  const ledger = createCallLedger(() => 1_000);
  const flaky = dropping(1, staleSocket(), FOUND).fetch;
  await boardSource(flaky, { ledger }).read("NBF-1");
  assert.deepEqual(ledger.figures().linear, { calls: 1, failures: 0, failuresPer100: 0 });
});

test("A11-345, fifth reopen: a call answered with a 503 and then a 200 is no failed call either", async () => {
  const ledger = createCallLedger(() => 1_000);
  let answered = 0;
  const unwell = (async () => new Response(JSON.stringify(FOUND), { status: (answered += 1) === 1 ? 503 : 200 })) as typeof globalThis.fetch;
  await boardSource(unwell, { ledger }).read("NBF-1");
  assert.deepEqual(ledger.figures().linear, { calls: 1, failures: 0, failuresPer100: 0 });
});

test("A11-359: a plan's download is tried again as a query is, so a plan read in fill does not fail on one dead connection", async () => {
  const dir = tmpDir("linear-download-");
  const link = "https://uploads.linear.app/a/plan.md";
  let gets = 0;
  const fetch = (async (url: string, init: RequestInit = {}) => {
    if (url === LINEAR_API) return new Response(JSON.stringify(attached()), { status: 200 });
    void init;
    gets += 1;
    if (gets === 1) throw staleSocket();
    return new Response("# plan", { status: 200, headers: { "content-type": "text/markdown" } });
  }) as typeof globalThis.fetch;
  const ticket = { key: "NBF-1", description: `see ${link}` } as Ticket;
  const files = await boardSource(fetch).download!(ticket, dir);
  assert.equal(gets, 2);
  assert.deepEqual(files.map((file) => readFileSync(file, "utf8")), ["# plan"]);
});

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
  assert.deepEqual(await source.search!("   "), []);
  assert.equal(requests.length, 0);
  assert.deepEqual((await source.search!(" queue the ticket ")).map((t) => t.key), ["NBF-4", "NBF-9"]);
  const { query, variables } = queried(requests);
  assert.equal(variables.term, "queue the ticket");
  assert.ok(query.includes("searchIssues(term: $term") && query.includes('state: { type: { nin: ["completed", "canceled", "duplicate"] } }'), "only open tickets are searched");
});

test("A11-378: a search for a key puts the open ticket of that key first, once, and leaves a closed one out", async () => {
  const open = linear([{ data: { searchIssues: { nodes: [node("NBF-9"), node("NBF-12")] } } }, { data: { issues: { nodes: [node("NBF-12")] } } }]);
  assert.deepEqual((await linearSource({ key: "k", fetch: open.fetch }).search!("nbf-12")).map((t) => t.key), ["NBF-12", "NBF-9"]);
  const closed = linear([{ data: { searchIssues: { nodes: [node("NBF-9")] } } }, { data: { issues: { nodes: [node("NBF-12", { state: { name: "Done", position: 5, type: "completed" } })] } } }]);
  assert.deepEqual((await linearSource({ key: "k", fetch: closed.fetch }).search!("NBF-12")).map((t) => t.key), ["NBF-9"]);
});

test("readComments() reads every page of a ticket's comments with their authors and times, and leaves out the board's claim records", async () => {
  const { fetch, requests } = linear([
    { data: { issues: { nodes: [{ id: "uuid-7", comments: commentPage([linearComment("The cause is the cache key.", "2026-10-20T12:00:00.000Z"), linearComment("atomaut: claimed by laptop.ab12cd34", "2026-10-20T13:00:00.000Z")], "c1") }] } } },
    { data: { issue: { comments: commentPage([linearComment("Synced from chat.", "2026-10-21T08:00:00.000Z", { externalUser: { name: "Pat Outside" } }), linearComment("Linked a pull request.", "2026-10-21T09:00:00.000Z", { botActor: { name: "GitHub" } })], null) } } },
  ]);
  const read = await linearSource({ key: "k", fetch }).readComments!("ABC-7");
  assert.deepEqual(read, { complete: true, comments: [
    { author: "Sam Reviewer", createdAt: "2026-10-20T12:00:00.000Z", body: "The cause is the cache key." },
    { author: "Pat Outside (outside the workspace)", createdAt: "2026-10-21T08:00:00.000Z", body: "Synced from chat." },
    { author: "GitHub (integration)", createdAt: "2026-10-21T09:00:00.000Z", body: "Linked a pull request." },
  ] });
  const second = JSON.parse(String(requests[1].init.body));
  assert.deepEqual(second.variables, { id: "uuid-7", after: "c1" }, "the next page starts where the first ended, on the ticket the first read found");
});

test("readComments() stops after ten pages and answers incomplete, and is refused for a ticket Linear has none of", async () => {
  const pages = [{ data: { issues: { nodes: [{ id: "uuid-7", comments: commentPage([linearComment("page 1", "2026-10-01T00:00:00.000Z")], "c1") }] } } },
    ...Array.from({ length: 9 }, (_, i) => ({ data: { issue: { comments: commentPage([linearComment(`page ${i + 2}`, "2026-10-01T00:00:00.000Z")], `c${i + 2}`) } } }))];
  const { fetch, requests } = linear(pages);
  const read = await linearSource({ key: "k", fetch }).readComments!("ABC-7");
  assert.equal(requests.length, 10);
  assert.deepEqual([read.comments.length, read.complete], [10, false]);
  const missing = linear([{ data: { issues: { nodes: [] } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: missing.fetch }).readComments!("ABC-404"), /Linear matched no ticket for ABC-404/);
});

test("readComments() names an integration with no name as such, and says so when the ticket goes while its later pages are read", async () => {
  const { fetch } = linear([{ data: { issues: { nodes: [{ id: "uuid-7", comments: commentPage([linearComment("Synced.", "2026-10-21T09:00:00.000Z", { botActor: { name: null } })], null) }] } } }]);
  assert.equal((await linearSource({ key: "k", fetch }).readComments!("ABC-7")).comments[0].author, "an unnamed integration");
  const gone = linear([{ data: { issues: { nodes: [{ id: "uuid-7", comments: commentPage([], "c1") }] } } }, { data: { issue: null } }]);
  await assert.rejects(linearSource({ key: "k", fetch: gone.fetch }).readComments!("ABC-7"), /ABC-7 was gone from Linear while its comments were read/);
});

test("HEY-272: a call that ran out of time says which phase it waited in, in its own line and in the retry's", async () => {
  const silent = createServer(() => undefined);
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  const request = freshFetchWith(50);
  const lines: string[] = [];
  const fetch = ((_url: string, init: RequestInit) => request(`http://127.0.0.1:${(silent.address() as AddressInfo).port}`, init)) as typeof globalThis.fetch;
  await assert.rejects(boardSource(fetch, { log: (line) => lines.push(line), sleep: async () => {} }).viewer!(), /fetch failed/).finally(() => { silent.closeAllConnections(); silent.close(); });
  const phases = "no answer within 0\\.05 s \\(connected \\d+ ms, sent \\d+ ms, no first byte; timer \\d+ ms late\\)";
  assert.match(lines[0], new RegExp(`^Linear: query viewer: \\d+ ms \\(${HELD}\\), sent \\d+ B, no answer \\(${phases}\\)$`));
  assert.match(lines[1], new RegExp(`^Linear: a call failed \\(${phases}\\), trying again`));
});
