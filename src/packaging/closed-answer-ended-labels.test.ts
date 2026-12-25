// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every read is the fake code host's rows (a world held in memory); the `run` the readers take is one that throws, and herdr and the ledgers are the injected `goneTest`
/**
 * An ended session's label is not asked for, because it is taken off every row afterwards, so asking for it bought nothing.
 * A listing that failed classifies no session as gone, so every label is asked for.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readClosedAnswerRows, withoutEndedAnswerSessions } from "../work-gate/causes/rows-answers.ts";
import { readOpenRowFollowUps } from "../work-gate.ts";
import { KEPT_ANSWERS_MAX_AGE_MS, type ConditionalReads } from "../work-gate/reads/read-memo-and-exit.ts";
import type { AskedRead, ClosedRow, LabelEntry, NumberedRow, RowWithNamedLabels } from "./closed-answer-ended-labels.types.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";

afterEach(() => forgetActivation());

const LABELS = ["answer:ceo", "answer:worker-8", "answer:worker-9", "answer:engineers", "answer:reviewer-1"];
const ENDED = new Set(["worker-8", "worker-9"]);
const isEnded = (session: string) => session !== "engineers" && ENDED.has(session);
const ended = () => isEnded;
// eslint-disable-next-line unicorn/consistent-boolean-name -- a function is named for the predicate it gives, and a function takes no question word
const everyEndedSession = () => true;
const refusingRun = (): string => {
  throw new Error("the fake code host acts on its own state: no gh is run");
};

function assertEveryLabelAsked(goneTest: Parameters<typeof readClosedAnswerRows>[1]): void {
  const { run, asked } = fakeRun();
  assert.deepEqual(readClosedAnswerRows(run, goneTest), []);
  assert.equal(asked.length, 2);
  for (const read of asked) assert.deepEqual(read.names, LABELS);
}

/**
 * The fake code host (A11-160, step 6; a stub `gh` before) holding the repository's answer labels and `rows` closed carrying them. `asked` is every closed read made of it (its kind and the labels it was asked for),
 * `all` is every read of the three, in order (`label list`, `issues`, `pullRequests`), and `world.failures` refuses a read by name. The `run` it returns throws: nothing reaches `gh`.
 */
function fakeRun(rows: ClosedRow[] = []) {
  const host = createFakeCodeHost();
  const { rowsWorld: world, rows: ops } = host;
  world.labelsCreated.push(...LABELS);
  for (const row of rows) world.rows.set(row.number, fakeRow(world, row.number, { title: row.title, state: "CLOSED", labels: row.labels, closedAt: "2026-10-01T00:00:00.000Z" }));
  const asked: AskedRead[] = [];
  const all: string[] = [];
  const labels = ops!.labelNamesWithPrefix;
  ops!.labelNamesWithPrefix = (request) => { all.push("label list"); return labels(request); };
  const carrying = ops!.closedRowsCarryingLabels;
  ops!.closedRowsCarryingLabels = (request) => { all.push(request.kind); asked.push({ kind: request.kind, names: request.names }); return carrying(request); };
  substituteCodeHost(host);
  return { run: refusingRun, asked, all, world };
}

test("#1636: the issues and the pull requests are asked for the labels of sessions that have not ended, and only those", () => {
  const { run, asked } = fakeRun();
  assert.deepEqual(readClosedAnswerRows(run, ended), []);
  assert.deepEqual(asked.map((read) => read.kind), ["issues", "pullRequests"]);
  for (const read of asked) assert.deepEqual(read.names, ["answer:ceo", "answer:engineers", "answer:reviewer-1"], "`engineers` is never ended and a session no ledger names is not");
});

test("#1636 CONTROL: with no goneTest, or one that cannot say, every label is asked for", () => {
  for (const goneTest of [undefined, () => null]) {
    assertEveryLabelAsked(goneTest);
  }
});

test("#1636: when every label is an ended session's nothing is read, and the answer is nobody owes (not the refusal `null`)", () => {
  const { run, asked } = fakeRun();
  assert.deepEqual(readClosedAnswerRows(run, () => everyEndedSession), []);
  assert.deepEqual(asked, []);
});

test("#1636: a row carrying a live label and an ended one still comes back, and the later pass takes only the ended label off it", () => {
  const row = { number: 7, title: "t", state: "CLOSED", labels: ["answer:ceo", "answer:worker-8"] };
  const { run } = fakeRun([row]);
  const rows = readClosedAnswerRows(run, ended) as RowWithNamedLabels[];
  assert.deepEqual(rows.map((r) => r.number), [7]);
  const kept = withoutEndedAnswerSessions(rows, { agents: () => ["ceo"], ended: () => new Map([["worker-8", 1]]), say: () => {} });
  assert.deepEqual(kept[0].labels.map((label: LabelEntry) => (typeof label === "string" ? label : label.name)), ["answer:ceo"]);
});

/**
 * The conditional a live gate has, over a scratch directory and a clock the test moves.
 * @param directory the scratch directory the kept answers live in
 * @param now the time a kept answer's age is measured at
 */
function keptOn(directory: string, now: number): ConditionalReads {
  return { ask: () => { throw new Error("the answer read asks through `run`, not `ask`"); }, dir: directory, now, repo: "a11ign/agent-org" } as unknown as ConditionalReads;
}

test("#1636: the closed answer read is kept for the same labels, asked again after the age, and a refusal is never kept", () => {
  const directory = temporaryDirectory("kept-answers-");
  const row = { number: 7, title: "t", state: "CLOSED", labels: ["answer:ceo"] };
  const { run, asked } = fakeRun([row]);
  const t0 = 1_000_000;
  assert.deepEqual((readClosedAnswerRows(run, ended, keptOn(directory, t0)) as NumberedRow[]).map((r) => r.number), [7]);
  const first = asked.length;
  assert.ok(first > 0);
  assert.deepEqual((readClosedAnswerRows(run, ended, keptOn(directory, t0 + KEPT_ANSWERS_MAX_AGE_MS - 1)) as NumberedRow[]).map((r) => r.number), [7]);
  assert.equal(asked.length, first);
  readClosedAnswerRows(run, ended, keptOn(directory, t0 + KEPT_ANSWERS_MAX_AGE_MS));
  assert.equal(asked.length, 2 * first);
  readClosedAnswerRows(run, null, keptOn(directory, t0 + KEPT_ANSWERS_MAX_AGE_MS + 1));
  assert.ok(asked.length > 2 * first);
});

test("#1636: a refused closed answer read is not kept, and no conditional (a test's run, the rehearsal) keeps nothing", () => {
  const directory = temporaryDirectory("kept-answers-");
  const { run, all, world } = fakeRun();
  const garbled = new SyntaxError("Unexpected token 'o', \"not json\" is not valid JSON");
  world.failures.set("closedRowsCarryingLabels issues", garbled);
  assert.equal(readClosedAnswerRows(run, ended, keptOn(directory, 5)), null);
  world.failures.delete("closedRowsCarryingLabels issues");
  const before = all.length;
  assert.deepEqual(readClosedAnswerRows(run, ended, keptOn(directory, 6)), []);
  assert.ok(all.length > before + 1, "the refusal was not kept: the graphql reads were asked again");
  const askedSoFar = all.length;
  readClosedAnswerRows(run, ended, null);
  readClosedAnswerRows(run, ended, null);
  assert.ok(all.length >= askedSoFar + 2 * 3, "with no conditional every call asks");
});

test("#1636: the follow-ups ask for the closed answers by the herdr listing they already hold, never a second read of herdr", () => {
  const { run, asked } = fakeRun([]);
  let listings = 0;
  const listing = () => { listings++; return [{ label: "ceo", status: "idle" }, { label: "worker-8", status: "idle" }, { label: "reviewer-1", status: "idle" }]; };
  readOpenRowFollowUps([], { run, listWorkspaces: listing, ended: () => new Map([["worker-8", 1], ["worker-9", 1]]) });
  assert.equal(listings, 1);
  const labels = new Set(asked.flatMap((read) => read.names));
  assert.ok(labels.has("answer:worker-8"), "a listed session is live whatever the ledger says");
  assert.ok(!labels.has("answer:worker-9"), "an unlisted ended session is not asked for");
  const none = fakeRun([]);
  readOpenRowFollowUps([], { run: none.run, listWorkspaces: () => null, ended: () => new Map([["worker-9", 1]]) });
  assert.ok(new Set(none.asked.flatMap((read) => read.names)).has("answer:worker-9"));
});
