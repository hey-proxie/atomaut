// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `fetch` and `security` are injected; nothing reaches Linear or the Keychain
/**
 * The Linear source's comments, claims, ticket text and pull request keywords, and the lookups that refuse a ticket Linear does not have.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { byText } from "../../../src/trace/triage-allocation.ts";
import { linearSource } from "../linear.ts";
import { linear, finishable, moved, commented, withoutId, claimed, claimComment, linearComment, commentPage } from "./linear-fixture.ts";
import type { TicketMissingError } from "./ticket-text-and-comments.types.ts";

test("A11-173: comment() posts the body through commentCreate on the ticket's id, in whatever state the ticket is in, and moves nothing", async () => {
  const { fetch, requests } = linear([{ data: { issues: { nodes: [{ id: "uuid-1" }] } } }, commented]);
  await linearSource({ key: "k", fetch }).comment!("NBF-1", "After-merge checks for NBF-1");
  const bodies = requests.map((r) => JSON.parse(String(r.init.body)));
  assert.equal(requests.length, 2, "one read of the ticket, one comment");
  assert.deepEqual(withoutId(bodies[1].variables), { issueId: "uuid-1", body: "After-merge checks for NBF-1" });
  assert.match(bodies[1].query, /commentCreate/);
});

test("A11-360: a ticket is found by its key whether or not Linear has archived it, by comment() and by a batch read", async () => {
  const posted = linear([{ data: { issues: { nodes: [{ id: "uuid-209" }] } } }, { data: { commentCreate: { success: true } } }]);
  await linearSource({ key: "k", fetch: posted.fetch }).comment!("A11-209", "c");
  assert.match(JSON.parse(String(posted.requests[0].init.body)).query, /issues\(first: 1, includeArchived: true, filter: /, "the lookup by team and number asks for archived tickets");
  const batch = linear([{ data: { k0: { nodes: [] } } }]);
  await linearSource({ key: "k", fetch: batch.fetch }).stateTypes!(["A11-209"]);
  assert.match(JSON.parse(String(batch.requests[0].init.body)).query, /k0: issues\(first: 1, includeArchived: true, filter: /, "the batch read asks for them too");
});

/**
 * Resolves to the error a promise rejects with, or to what it resolves to when it does not reject.
 * @param promise the promise to settle
 */
const errorOrValue = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    return await promise;
  } catch (error) {
    return error;
  }
};

test("A11-360: a lookup that matches nothing names the filter it asked with, and does not say the ticket does not exist", async () => {
  const none = linear([{ data: { issues: { nodes: [] } } }]);
  const error = await errorOrValue(linearSource({ key: "k", fetch: none.fetch }).comment!("a11-9", "c"));
  assert.equal((error as Error).message, "Linear matched no ticket for a11-9 (filter: team key A11, number 9, archived tickets included)");
  assert.doesNotMatch((error as Error).message, /has no ticket/);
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

test("A11-92: Linear's own pull request words are the keywords a source hands the brief and pr:open", () => {
  const { closing, nonClosing } = linearSource({ key: "k", fetch: linear([]).fetch }).keywords!;
  assert.deepEqual([closing, nonClosing], ["Closes", "Refs"]);
});

test("A11-178: the closing words are Linear's twenty magic words, close, fix, resolve, complete and implement, each in its -s, -d or -ed, and -ing forms", () => {
  const words = linearSource({ key: "k", fetch: linear([]).fetch }).keywords?.closingWords;
  assert.deepEqual([...(words ?? [])].toSorted(byText), [
    "close", "closed", "closes", "closing", "complete", "completed", "completes", "completing", "fix", "fixed", "fixes", "fixing",
    "implement", "implemented", "implementing", "implements", "resolve", "resolved", "resolves", "resolving",
  ]);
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
  const noComment = linear([claimed("uuid-1"), { data: { commentCreate: { success: false } } }]);
  await assert.rejects(linearSource({ key: "k", fetch: noComment.fetch }).claim!("NBF-1", "c.1"), /Linear did not post a comment on NBF-1/);
});

test("A11-168: claims() answers the claimant of each key's latest claim in one aliased request, and leaves out a key with no claim, a missing ticket and a comment that names no claimant", async () => {
  const empty = { data: { k0: { nodes: [{ comments: { nodes: [] } }] }, k1: { nodes: [] }, k2: { nodes: [{ comments: { nodes: [{ body: "atomaut: claimed by ", createdAt: "2026-10-21T10:00:00Z" }] } }] },
    k3: { nodes: [{ comments: { nodes: [claimComment("old.1", "2026-10-20T10:00:00Z"), claimComment("new.2", "2026-10-21T10:00:00Z")] } }] } } };
  const { fetch, requests } = linear([empty]);
  const found = await linearSource({ key: "k", fetch }).claims!(["NBF-1", "NBF-404", "NBF-3", "NBF-4"]);
  assert.deepEqual([...found], [["NBF-4", "new.2"]]);
  assert.equal(requests.length, 1);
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
  const read = await linearSource({ key: "k", fetch }).readComments!("ABC-7");
  assert.equal(read.comments[0].author, "an unnamed integration");
  const gone = linear([{ data: { issues: { nodes: [{ id: "uuid-7", comments: commentPage([], "c1") }] } } }, { data: { issue: null } }]);
  await assert.rejects(linearSource({ key: "k", fetch: gone.fetch }).readComments!("ABC-7"), /ABC-7 was gone from Linear while its comments were read/);
});

/** Whether `error` carries the marker of a ticket the tracker does not have (HEY-272). */
const isMarked = (error: unknown): boolean => (error as TicketMissingError).ticketMissing === true;

const found = { data: { issues: { nodes: [{ id: "uuid-1" }] } } };
const refusedWith = (message: string) => ({ errors: [{ message }] });

test("HEY-272: a comment refused with Entity not found carries the missing-ticket marker, and another GraphQL error does not", async () => {
  const isMarkedRefusal = async (message: string): Promise<boolean> => {
    const refused = linear([found, refusedWith(message)]);
    const thrown = await errorOrValue(linearSource({ key: "k", fetch: refused.fetch }).comment!("NBF-1", "c"));
    assert.ok(Error.isError(thrown), message);
    return isMarked(thrown);
  };
  assert.equal(await isMarkedRefusal("Entity not found: Issue - Could not find referenced Issue."), true);
  assert.equal(await isMarkedRefusal("Entity not found"), true);
  assert.equal(await isMarkedRefusal("Argument Validation Error"), false);
});

test("HEY-272: a lookup that matches nothing carries the marker on a comment and on a completion", async () => {
  const none = { data: { issues: { nodes: [] } } };
  const source = () => linearSource({ key: "k", fetch: linear([none]).fetch });
  await assert.rejects(source().comment!("NBF-1", "c"), isMarked);
  await assert.rejects(source().complete!("NBF-1", "c"), isMarked);
});

const completing = (message: string) => linearSource({ key: "k", fetch: linear([finishable("started", "In Progress"), refusedWith(message)]).fetch }).complete!("NBF-1", "c");

test("HEY-272: a state change refused for want of the issue is marked, and one refused for want of the state is not", async () => {
  await assert.rejects(completing("Entity not found: Issue"), isMarked);
  await assert.rejects(completing("Entity not found: WorkflowState"), (error: unknown) => !isMarked(error));
});
