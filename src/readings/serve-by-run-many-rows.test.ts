// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every `claude` call is an injected stub and every tracker call is a stub port; nothing here reaches a tracker, a model or a pane.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyDecision } from "../decision-run/apply.ts";
import { serveByRun } from "./serve-by-run.ts";
import type { ServeOrder } from "./serve-by-run.types.ts";
import type { PostedChange, PostedDecision, ServeOverrides } from "./serve-by-run-many-rows.types.ts";
import type { DecisionAction, DecisionClass } from "../decision-run/registry.types.ts";
import type { ItemRef, TicketItem, TicketPort } from "../ticket-port/port.types.ts";
import assert from "node:assert/strict";

const ROOT = mkdtempSync(join(tmpdir(), "serve-by-run-1133-"));
after(() => rmSync(ROOT, { recursive: true, force: true }));
const caseCount = { made: 0 };
const fresh = (): string => { const directory = join(ROOT, `case-${(caseCount.made += 1)}`); mkdirSync(directory, { recursive: true }); return directory; };

const SCOPE = "a11ign/agent-org";
const NOW = Date.parse("2026-10-12T10:00:00.000Z");
const ref = (id: number): ItemRef => ({ tracker: "github", scope: SCOPE, id });
const OPENED = { at: "2026-10-12T09:00:00.000Z", actor: "someone", kind: "item-opened" } as const;
const row = (id: number, events: TicketItem["events"] = [OPENED]): TicketItem => ({
  ref: ref(id), title: `Row ${id}`, body: `Row ${id} is a backlog row.`, state: "backlog", flags: [],
  relations: { blockedBy: [], parent: null, children: [], linkedChanges: [], notBefore: null, waitingFor: [] }, events,
});
const rows = (): Map<number, TicketItem> => new Map([11, 12, 13, 14].map((id) => [id, row(id)]));
const SERVED = 11;
const ORDER: ServeOrder = { session: "ceo", cause: "answer-owed", causeKey: `ceo/answer-owed/${SCOPE}#${SERVED}`, prompt: "Decide the rows you examined, and say why in one sentence." };
const SEATS = JSON.stringify({ "answer-owed": "run" });
const RUN_REPLY = JSON.stringify({ structured_output: { answer: "approve", text: "It may start." }, session_id: "run-abc", total_cost_usd: 0.01,
  usage: { cache_read_input_tokens: 10, cache_creation_input_tokens: 5 } });

const post = (id: number): DecisionAction => ({ type: "post", item: ref(id), kind: "decision", text: "It may start." });
const change = (id: number): DecisionAction => ({ type: "change", item: ref(id), change: { state: "ready" } });
const classWith = (actions: readonly DecisionAction[]): DecisionClass => ({
  cause: "answer-owed",
  schema: { type: "object", required: ["answer", "text"], properties: { answer: { type: "string" }, text: { type: "string" } } },
  allowed: ["approve", "hold"],
  buildQuestion: () => ({ text: "May they start?", default: "hold", allowed: ["approve", "hold"] }),
  actionsFor: () => actions,
});

/**
 * One serve of the order, with `actions` as the class's answer, and `applyDecision` wrapped so each row it is handed is named.
 * @param actions the decision class's answer, whatever the run said
 * @param over the optional named-items lookup and the rows to serve over
 * @param over.named the rows the class named, when the test gives them
 * @param over.items the rows to serve over, in place of the default fixture
 */
async function serve(actions: readonly DecisionAction[], over: ServeOverrides = {}) {
  const directory = fresh();
  writeFileSync(join(directory, "seats.json"), SEATS);
  const { port, log } = portOver(over.items ?? rows());
  const applied: number[] = [];
  const result = await serveByRun(ORDER, {
    classes: new Map([["answer-owed", classWith(actions)]]), seats: { path: join(directory, "seats.json") }, itemOf: () => ref(SERVED), port: () => port,
    run: { exec: async () => ({ exitCode: 0, stdout: RUN_REPLY, timedOut: false }), cwd: directory },
    stateDir: fresh(), roleExcerpt: () => "# ceo\nYou decide.", now: () => NOW,
    apply: (p, input) => { applied.push(input.ref.id); return applyDecision(p, input); },
    ...(over.named === undefined ? {} : { namedItems: over.named }),
  });
  return { result, log, applied };
}

/**
 * A port over the given rows that logs each write with the row it went to.
 * @param items the rows the port reads from, by row number
 */
function portOver(items: Map<number, TicketItem>) {
  const log = { posts: [] as PostedDecision[], changes: [] as PostedChange[] };
  const port = {
    readItem: (r: ItemRef) => items.get(r.id) ?? null,
    postDecision: (r: ItemRef, decision: unknown) => { log.posts.push({ id: r.id, decision }); return `comment-${r.id}`; },
    changeState: (r: ItemRef, c: unknown) => { log.changes.push({ id: r.id, change: c }); return true; },
  } as unknown as TicketPort;
  return { port, log };
}

test("POSITIVE CONTROL: three posts, each on a different row the class named, are served and each row is applied once through applyDecision", async () => {
  const served = await serve([post(11), change(11), post(12), change(12), post(13), change(13)], { named: () => [ref(12), ref(13)] });
  assert.equal(served.result.outcome, "served", JSON.stringify(served.result));
  assert.deepEqual(served.applied, [11, 12, 13], "applyDecision was given each row, in order, once");
  assert.deepEqual(served.log.posts.map((p) => p.id), [11, 12, 13]);
  assert.deepEqual(served.log.changes, [11, 12, 13].map((id) => ({ id, change: { state: "ready" } })));
});

test("POSITIVE CONTROL: a row the class named that has no change is posted and changes nothing", async () => {
  const served = await serve([post(11), change(11), post(12)], { named: () => [ref(12)] });
  assert.equal(served.result.outcome, "served", JSON.stringify(served.result));
  assert.deepEqual(served.log.posts.map((p) => p.id), [11, 12]);
  assert.deepEqual(served.log.changes.map((c) => c.id), [11]);
});

test("POSITIVE CONTROL: one post and one change on the served row still serves exactly as before", async () => {
  const served = await serve([post(11), change(11)]);
  assert.equal(served.result.outcome, "served", JSON.stringify(served.result));
  assert.deepEqual(served.applied, [11]);
  assert.deepEqual(served.log.posts.map((p) => p.id), [11]);
});

test("NEGATIVE CONTROL: a post on a row the class did not name is refused before ANY row is written, and the order is the seat's", async () => {
  const served = await serve([post(11), change(11), post(12), change(12), post(14), change(14)], { named: () => [ref(12)] });
  assert.deepEqual(served.result, { outcome: "fallback", reason: "no-action" });
  assert.deepEqual(served.applied, [], "applyDecision was never called");
  assert.deepEqual(served.log, { posts: [], changes: [] }, "nothing was written");
});

test("NEGATIVE CONTROL: a row the class named, with a post on it and a change elsewhere, is refused", async () => {
  const served = await serve([post(11), change(11), change(12)], { named: () => [ref(12)] });
  assert.deepEqual(served.result, { outcome: "fallback", reason: "no-action" });
  assert.deepEqual(served.log, { posts: [], changes: [] });
});

test("NEGATIVE CONTROL: a stale row part-way stops the batch, falls back with apply:stale, and names how many rows were already written", async () => {
  const items = rows();
  items.set(12, row(12, [OPENED, { at: "2026-10-12T10:00:01.000Z", actor: "someone", kind: "flag-added" }] as TicketItem["events"]));
  const served = await serve([post(11), change(11), post(12), change(12), post(13), change(13)], { named: () => [ref(12), ref(13)], items });
  assert.equal(served.result.outcome, "fallback", JSON.stringify(served.result));
  assert.deepEqual(served.result, { outcome: "fallback", reason: "apply:stale, 1 of 3 written" });
  assert.deepEqual(served.applied, [11, 12], "row 13 was never handed to applyDecision");
  assert.deepEqual(served.log.posts.map((p) => p.id), [11], "only the row written before the stale one is on the tracker");
});

test("NEGATIVE CONTROL: a stale first row names that none were written", async () => {
  const items = rows();
  items.set(11, row(11, [OPENED, { at: "2026-10-12T10:00:01.000Z", actor: "someone", kind: "flag-added" }] as TicketItem["events"]));
  const served = await serve([post(11), change(11), post(12)], { named: () => [ref(12)], items });
  assert.equal(served.result.outcome, "fallback", JSON.stringify(served.result));
  assert.deepEqual(served.result, { outcome: "fallback", reason: "apply:stale, 0 of 2 written" });
  assert.deepEqual(served.log, { posts: [], changes: [] });
});
