/**
 * Split out of `plugins/linear/linear.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: BoardSeams, FIELDS, FOUND, GITHUB_BOT, HELD, assertAsksForOwnTickets, assertListsWholeScope, assertMovedToWorking, assertNoBareSummary, assertNotCompleted, assertNotMovedToWorking, assertNotRestored, assertStateLeftAlone, assertTriedAgain, attached, blocked, boardSource, claimComment, claimed, commentPage, commented, completedWith, created, done, dropping, finishable, linear, linearComment, move, moved, node, notCreated, notDone, planFiles, planning, queried, signed, sleeping, staleSocket, withoutId, working.
 */
// @ts-check

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../src/lib/tmp-fixture.ts";
import type { PickScope } from "../../src/ticket-mode/settings.ts";
import { depsFor } from "../../src/plugins/loader.ts";
import { fakePluginDeps } from "../../src/plugins/fakes/deps.ts";
import { createCallLedger, type CallLedger } from "../../src/ticket-mode/call-outcomes.ts";
import { ATTEMPT_MS, createOutsideClient } from "../../src/ticket-mode/outside-client.ts";
import { LINEAR_API, linearSource } from "./linear.ts";

export const node = (identifier: string, extra: Record<string, unknown> = {}) => ({
  identifier, title: `Title ${identifier}`, description: null, url: `https://linear.app/x/issue/${identifier}`, branchName: identifier.toLowerCase(),
  priority: 2, state: { name: "Backlog", position: 0 }, team: { key: identifier.split("-")[0] }, project: { name: "Visual Explorer - GA" }, parent: null, ...extra,
});

export /** Linear's answer to the read of a ticket's attachments. */
const attached = (...nodes: { url: string; title: string }[]) => ({ data: { issues: { nodes: [{ attachments: { nodes } }] } } });

export /** The GraphQL request a recorded call sent, read back as its query and variables. */
const queried = (requests: { init: RequestInit }[]): { query: string; variables: Record<string, unknown> } => JSON.parse(String(requests[0].init.body));

export /** Linear's answer to the read attachPlan starts with: the ticket's id, its state's type, its team's states and its uploads. */
const planning = (type: string, ...uploads: { url: string; title: string }[]) => ({ data: { issues: { nodes: [{
  id: "uuid-1", state: { type, name: type === "backlog" ? "Backlog" : "In Progress" }, team: { states: { nodes: [{ id: "s-backlog", name: "Backlog" }, { id: "s-planned", name: "Planned" }] } }, attachments: { nodes: uploads },
}] } } });

export const signed = (n: number) => ({ data: { fileUpload: { success: true, uploadFile: { uploadUrl: `https://storage.example/upload-${n}?sig=1`, assetUrl: `https://uploads.linear.app/org/asset-${n}`,
  headers: [{ key: "x-goog-content-length-range", value: "1,100" }] } } } });

export /** Linear's answer to a mutation it carried out, and to one it did not. */
const done = { data: { issueUpdate: { success: true }, attachmentCreate: { success: true } } };

export const notDone = { data: { issueUpdate: { success: false }, attachmentCreate: { success: false } } };

export const planFiles = () => {
  const dir = tmpDir("linear-plan-");
  const plan = join(dir, "NBF-1-0001-plan-fit-to-view.md");
  const adr = join(dir, "NBF-1-adr-0001-zoom-anchor.md");
  writeFileSync(plan, "# Fit to view\n");
  writeFileSync(adr, "# Zoom anchor\n");
  return [plan, adr];
};

export /** Checks that attaching a plan to a ticket in a `type` state, with the planner naming `state`, moves nothing. */
async function assertStateLeftAlone(type: string, state: string | null): Promise<void> {
  const [plan] = planFiles();
  const { fetch, requests } = linear([planning(type), signed(1), done], { "https://storage.example/upload-1?sig=1": { status: 200 } });
  await linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], state);
  assert.equal(requests.some((r) => r.url === LINEAR_API && /issueUpdate/.test(String(r.init.body))), false, `${type}, ${state}`);
}

export /** Linear's answer to moveToWorkingState's read: the ticket's id, its state, and its team's states. */
const working = (type: string, name: string) => ({ data: { issues: { nodes: [{
  id: "uuid-1", state: { type, name }, team: { states: { nodes: [{ id: "s-planned", name: "Planned" }, { id: "s-progress", name: "In Progress" }] } },
}] } } });

export /** Checks that a ticket in the state `name`, of `type`, is moved to In Progress. */
async function assertMovedToWorking(type: string, name: string): Promise<void> {
  const { fetch, requests } = linear([working(type, name), done]);
  assert.deepEqual(await linearSource({ key: "k", fetch }).moveToWorkingState!("NBF-1", "In Progress"), { moved: { from: name, to: "In Progress" }, note: null }, type);
  const update = requests.map((r) => JSON.parse(String(r.init.body))).find((b) => /issueUpdate/.test(b.query));
  assert.deepEqual(update?.variables, { id: "uuid-1", stateId: "s-progress" }, type);
}

export /** Checks that a ticket in the state `name`, of `type`, is only read. */
async function assertNotMovedToWorking(type: string, name: string): Promise<void> {
  const { fetch, requests } = linear([working(type, name)]);
  assert.deepEqual(await linearSource({ key: "k", fetch }).moveToWorkingState!("NBF-1", "In Progress"), { moved: null, note: null });
  assert.equal(requests.length, 1, `${type}: only read`);
}

export /** Checks that restoring leaves a ticket a person moved to `name`, of `type`, where it is. */
async function assertNotRestored(type: string, name: string): Promise<void> {
  const { fetch, requests } = linear([working(type, name)]);
  assert.equal(await linearSource({ key: "k", fetch }).restoreState!("NBF-1", { from: "Planned", to: "In Progress" }), null, name);
  assert.equal(requests.length, 1, `${name}: only read`);
}

export /** Linear's answer to the read of the blocked ticket: its id, and the tickets already recorded as blocking it. */
const blocked = (...blockers: string[]) => ({ data: { issues: { nodes: [{ id: "uuid-blocked", inverseRelations: { nodes: [
  ...blockers.map((identifier) => ({ type: "blocks", issue: { identifier } })),
  { type: "related", issue: { identifier: "NBF-3" } },
] } }] } } });

export const created = { data: { issueRelationCreate: { success: true } } };

export const notCreated = { data: { issueRelationCreate: { success: false } } };

export /**
 * The fields every list reads, as the board has always read them, each ticket's open sub-issues since A11-76, and its labels with their groups
 * since the Pick view filters by label group. Each addition is a field of the same request, never a request of its own, and is changed here on
 * purpose: this pin is what notices a field list that grew or shrank by accident.
 */
const FIELDS = "identifier title description updatedAt url branchName priority state { name position type } team { key } project { name summary: description } assignee { id name } parent { identifier } "
  + 'children(first: 50, filter: { state: { type: { nin: ["completed", "canceled", "duplicate"] } } }) { nodes { identifier } } attachments(first: 50) { nodes { url title } } '
  + "labels(first: 50) { nodes { name parent { name } } }";

export /** Checks that the Pick view's list of the `source` is asked for with the query `before`. */
async function assertAsksForOwnTickets(source: (fetch: typeof globalThis.fetch) => ReturnType<typeof linearSource>, before: string): Promise<void> {
  const { fetch, requests } = linear([{ data: { viewer: { assignedIssues: { nodes: [node("NBF-1")], pageInfo: { hasNextPage: false, endCursor: null } } } } }]);
  assert.deepEqual((await source(fetch).assigned()).map((t) => t.key), ["NBF-1"]);
  assert.equal(String(requests[0].init.body), JSON.stringify({ query: before, variables: { after: null } }), "the same request, byte for byte");
}

export /** Checks that `pick` lists both pages of its open tickets, asked with `filter` and its name sent in `variables`. */
async function assertListsWholeScope(pick: PickScope, { filter, variables }: { filter: string; variables: Record<string, string> }): Promise<void> {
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

export /** A ticket in state `type` and `name`, with its team's states: a started one, and the completed states given, each with its position. */
const finishable = (type: string, name: string, completed: { id: string; name: string; position: number }[] = [{ id: "s-done", name: "Done", position: 3 }]) => ({
  data: { issues: { nodes: [{ id: "uuid-1", state: { type, name }, team: { states: { nodes: [
    { id: "s-progress", name: "In Progress", type: "started", position: 1 }, ...completed.map((state) => ({ ...state, type: "completed" })),
  ] } } }] } } });

export const moved = { data: { issueUpdate: { success: true } } };

export const commented = { data: { commentCreate: { success: true } } };

export /** What a call's line says of the event loop. */
const HELD = "loop held \\d+ ms at longest, \\d+ ms in all";

export /** A create's variables, the `rest` of them, but for the `id` it names itself by, which is new on every run (HEY-272). */
const withoutId = ({ id, ...rest }: Record<string, unknown>): Record<string, unknown> => (assert.equal(typeof id, "string"), rest);

export /** Checks that completing a ticket already in a `type` state only reads it. */
async function assertNotCompleted(type: string): Promise<void> {
  const { fetch, requests } = linear([finishable(type, "Done")]);
  assert.equal(await linearSource({ key: "k", fetch }).complete!("NBF-1", "c"), null, type);
  assert.equal(requests.length, 1, `${type}: only read`);
}

export /** A ticket Linear holds in Done (`s-done`), whose team has In Progress and Todo, with the history `moves` give. */
const completedWith = (moves: unknown[], state = { id: "s-done", type: "completed", name: "Done" }) => ({ data: { issues: { nodes: [{
  id: "uuid-1", state, team: { states: { nodes: [{ id: "s-todo", name: "Todo", type: "unstarted" }, { id: "s-progress", name: "In Progress", type: "started" }, { id: "s-done", name: "Done", type: "completed" }] } },
  history: { nodes: moves },
}] } } });

export const move = (createdAt: string, over: Record<string, unknown> = {}) => ({ createdAt, toState: { id: "s-done" }, fromState: { id: "s-progress", name: "In Progress" }, actor: null, botActor: null, ...over });

export const GITHUB_BOT = { name: "GitHub", type: "github" };

export /** Checks that the first query of `requests` names no field `bare` matches, and reads a project's text under its alias. */
function assertNoBareSummary(requests: ReturnType<typeof linear>["requests"], bare: RegExp): void {
  const text = JSON.parse(String(requests[0].init.body)).query as string;
  assert.equal(bare.test(text), false, `a bare \`summary\` field in: ${text.slice(0, 80)}`);
  assert.ok(!text.includes("project {") || text.includes("summary: description"), "a project's text is read as `summary: description`");
}

export const claimed = (id: string, ...comments: { body: string; createdAt: string }[]) => ({ data: { issues: { nodes: [{ id, comments: { nodes: comments } }] } } });

export const claimComment = (claimant: string, createdAt: string) => ({ body: `atomaut: claimed by ${claimant}`, createdAt });

export /** A fetch that fails the first `failures` calls to Linear with what Node throws for a dropped connection, then answers `page`, recording the headers of every call. */
function dropping(failures: number, failure: unknown, page: unknown) {
  const calls: Headers[] = [];
  const fetch = (async (_url: string, init: RequestInit = {}) => {
    calls.push(new Headers(init.headers));
    if (calls.length <= failures) throw failure;
    return new Response(JSON.stringify(page), { status: 200 });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

export const staleSocket = () => new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });

export const FOUND = { data: { issues: { nodes: [node("NBF-1")] } } };

export /** A `sleep` that waits for nothing and records how long it was asked to. */
const sleeping = () => { const waits: number[] = []; return { waits, sleep: async (ms: number) => { waits.push(ms); } }; };

export type BoardSeams = Readonly<{ sleep?: (ms: number) => Promise<void>; ledger?: CallLedger; attemptMs?: number; stateDir?: string; log?: (line: string) => void; now?: () => number }>;

export /** Checks that a call answered with `status` is made again and then answered. */
async function assertTriedAgain(status: number): Promise<void> {
  const answers = [new Response("busy", { status }), new Response(JSON.stringify(FOUND), { status: 200 })];
  const fetch = (async () => answers.shift()) as unknown as typeof globalThis.fetch;
  assert.equal((await boardSource(fetch).read("NBF-1"))?.title, "Title NBF-1", `after a ${status}`);
  assert.equal(answers.length, 0);
}

export /** One comment as Linear answers it, written by a person of the workspace unless `who` says otherwise. */
const linearComment = (body: string, createdAt: string, who: Record<string, unknown> = { user: { name: "Sam Reviewer" } }) => ({ body, createdAt, user: null, externalUser: null, botActor: null, ...who });

export const commentPage = (nodes: unknown[], next: string | null) => ({ nodes, pageInfo: { hasNextPage: next !== null, endCursor: next } });

export /** A Linear that answers GraphQL from `pages` in order, and recording every request. */
function linear(pages: unknown[], uploads: Record<string, { status: number; body?: string; type?: string }> = {}) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    requests.push({ url, init });
    if (url === LINEAR_API) return new Response(JSON.stringify(pages.shift()), { status: 200 });
    const upload = uploads[url] ?? { status: 404 };
    return new Response(upload.body ?? "", { status: upload.status, headers: { "content-type": upload.type ?? "image/png" } });
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

export /** The Linear source the board builds for `request`: the outside client the loader gives a tracker (A11-436), over its own ledger, with its waits and its attempt time as seams. */
function boardSource(request: typeof globalThis.fetch, seams: BoardSeams = {}) {
  const { sleep = sleeping().sleep, ledger = createCallLedger(() => 1_000), attemptMs, ...source } = seams;
  const client = createOutsideClient({ ledger, sleep, ...(attemptMs === undefined ? {} : { attemptMs: { ...ATTEMPT_MS, linear: attemptMs } }) });
  return linearSource({ key: "k", fetch: request, outside: depsFor("tracker", fakePluginDeps({ fetch: request }), client).outside, ...source });
}
