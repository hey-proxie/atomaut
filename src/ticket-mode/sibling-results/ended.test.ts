/** When a ticket ends: its leftovers, its parent and the reasons it shares are saved once, and a read that fails is tried again. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { NO_MARKS } from "../board-filing/held/marks.ts";
import { settled, setup } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { READ_PER_PASS, syncSiblingResults } from "./ended.ts";
import { leftoversPath, readAllLeftovers } from "./file.ts";
import { ASKS_SINCE } from "./proposal.ts";
import { questionsOf } from "./questions.ts";
import type { LeftoversFile } from "./sibling-results.types.ts";

const pullOf = (key: string): string => `https://github.com/o/app/pull/${key.slice(2)}`;

const finished = (key: string, more: Readonly<Record<string, unknown>> = {}): Entry =>
  ({ ticket: { key, parent: "P-1" }, phase: "finished", finishedAt: ASKS_SINCE, outcome: { kind: "ready-pr", prs: [{ repo: "o/app", url: pullOf(key) }] }, pullStates: { [pullOf(key)]: "merged" }, ...more } as unknown as Entry);

const table = (...places: string[]): string => `| Place | Cause |\n|---|---|\n${places.map((place) => `| ${place} | a race |`).join("\n")}`;

/** A board over `entries`, whose code host answers `bodies` by ticket and fails for a ticket that has none. */
function boardOf(entries: readonly Entry[], bodies: Record<string, string>) {
  const stateDirectory = temporaryDirectory("ended-");
  const asked: string[] = [];
  const codeHost = { readMergedFindings: async (url: string) => {
    const key = `T-${url.split("/").at(-1)}`;
    asked.push(key);
    return Object.hasOwn(bodies, key) ? { title: key, number: 1, body: bodies[key], sections: [] } : null;
  } };
  let now = 1;
  const context = { codeHost, store: { get: () => ({ entries }) }, settings: { stateDir: stateDirectory }, now: () => now++ } as unknown as PoolContext;
  return {
    asked, context, stateDir: stateDirectory, sync: () => syncSiblingResults(context),
    saved: (key: string): LeftoversFile | null => (existsSync(leftoversPath(stateDirectory, key)) ? JSON.parse(readFileSync(leftoversPath(stateDirectory, key), "utf8")) as LeftoversFile : null),
  };
}

test("a finished ticket's leftovers and parent are saved once, with their marks", async () => {
  const board = boardOf([finished("T-1")], { "T-1": table("one") });
  await board.sync();
  await board.sync();
  assert.deepEqual(board.asked, ["T-1"]);
  assert.deepEqual(board.saved("T-1"), { v: 1, ticket: "T-1", parent: "P-1", at: 1, endedAt: ASKS_SINCE, pulls: [pullOf("T-1")], leftovers: [{ ticket: "T-1", place: "one", reason: "a race", open: true, timing: true }], shared: [] });
});

test("a read that fails writes nothing and is tried again", async () => {
  const bodies: Record<string, string> = {};
  const board = boardOf([finished("T-1")], bodies);
  await board.sync();
  assert.equal(board.saved("T-1"), null);
  bodies["T-1"] = table("one");
  await board.sync();
  assert.equal(board.saved("T-1")?.leftovers.length, 1);
});

test(`at most ${READ_PER_PASS} tickets are read in one refresh, and one whose read failed goes behind the others`, async () => {
  const keys = Array.from({ length: 7 }, (_, at) => `T-${at + 1}`);
  const board = boardOf(keys.map((key) => finished(key)), Object.fromEntries(keys.slice(1).map((key) => [key, ""])));
  await board.sync();
  assert.deepEqual(board.asked, keys.slice(0, 5));
  board.asked.length = 0;
  await board.sync();
  assert.deepEqual(board.asked, ["T-6", "T-7", "T-1"]);
});

test("a run that is not finished, is partial or has an open pull request is not read", async () => {
  const board = boardOf([
    finished("T-1", { phase: "queued" }), finished("T-2", { partial: "step 1 of 2" }), finished("T-3", { pullStates: { [pullOf("T-3")]: "open" } }), finished("T-4", { pullStates: { [pullOf("T-4")]: "closed" } }),
  ], {});
  await board.sync();
  assert.deepEqual(board.asked, []);
});

test("a ticket with no parent is compared only with itself", async () => {
  const board = boardOf([finished("T-1"), finished("T-2", { ticket: { key: "T-2" } })], { "T-1": table("a", "b"), "T-2": table("c") });
  await board.sync();
  assert.deepEqual(board.saved("T-2")?.shared, []);
  assert.equal(board.saved("T-2")?.parent, null);
});

test("a later sibling updates the one filing and adds no second", async () => {
  const board = boardOf([finished("T-1"), finished("T-2"), finished("T-3")], { "T-1": table("a", "b"), "T-2": table("c"), "T-3": table("d") });
  await board.sync();
  const files = ["T-1", "T-2", "T-3"].map((key) => board.saved(key) as LeftoversFile);
  assert.deepEqual(files.map(({ shared }) => shared.map(({ places }) => places.length)), [[], [3], [4]]);
  const proposals = questionsOf(files.toReversed(), NO_MARKS);
  assert.deepEqual(proposals.map(({ id, title }) => [id, title]), [["same-reason:P-1:timing", "4 places give timing as the reason (T-1, T-2, T-3): is it one cause?"]]);
});

test("a code host that reads no merged pull request gives no leftovers", async () => {
  const board = boardOf([finished("T-1")], { "T-1": table("one") });
  await syncSiblingResults({ ...board.context, codeHost: {} } as unknown as PoolContext);
  assert.equal(board.saved("T-1"), null);
});

test("a ticket that merges another pull request later is read again", async () => {
  const bodies = { "T-1": table("one"), "T-2": table("two") };
  const entries = [finished("T-1")];
  const board = boardOf(entries, bodies);
  await board.sync();
  entries[0] = finished("T-1", { outcome: { kind: "ready-pr", prs: [{ repo: "o/app", url: pullOf("T-1") }, { repo: "o/app", url: pullOf("T-2") }] }, pullStates: { [pullOf("T-1")]: "merged", [pullOf("T-2")]: "merged" } });
  await board.sync();
  await board.sync();
  assert.deepEqual(board.asked, ["T-1", "T-1", "T-2"]);
  assert.deepEqual(board.saved("T-1")?.leftovers.map(({ place }) => place), ["one", "two"]);
});

test("a parent's own shared reason and its children's are one proposal that hides neither", async () => {
  const board = boardOf([finished("T-1", { ticket: { key: "P-1" } }), finished("T-2")], { "T-1": table("a", "b", "c"), "T-2": table("d", "e", "f") });
  await board.sync();
  const [proposal, ...others] = questionsOf([board.saved("P-1") as LeftoversFile, board.saved("T-2") as LeftoversFile], NO_MARKS);
  assert.deepEqual(others, []);
  assert.match(proposal.title, /^6 places /);
});

test("the board's refresh saves what a finished ticket left", async () => {
  const host = createFakeCodeHost();
  host.seedPull("o/app", 1, { state: "merged", findings: { title: "t", number: 1, body: table("one"), sections: [] } });
  const made = setup({ max: 1, keys: ["NBF-1"], codeHost: host });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "o/app", url: pullOf("T-1") }] }, pullStates: { [pullOf("T-1")]: "merged" } }) as Entry) });
  await made.pool.refreshTracker();
  await settled();
  assert.ok(existsSync(leftoversPath(made.settings.stateDir, "NBF-1")));
});

test("a file whose shared reasons are not as the board writes them is named as unread", async () => {
  const board = boardOf([finished("T-1")], { "T-1": table("a", "b", "c") });
  await board.sync();
  const path = leftoversPath(board.stateDir, "T-1");
  writeFileSync(path, readFileSync(path, "utf8").replace('"kind": "timing"', '"kind": 5'));
  const { files, unread } = await readAllLeftovers(board.stateDir);
  assert.deepEqual([files.length, unread.map(({ why }) => why)], [0, ["it is not a leftovers file"]]);
});

const ABC = { "T-1": table("a", "b", "c") };

test("HEY-720: a ticket that ended before the board first asked is saved with its leftovers and raises nothing", async () => {
  const board = boardOf([finished("T-1", { finishedAt: ASKS_SINCE - 1 })], ABC);
  await board.sync();
  const file = board.saved("T-1") as LeftoversFile;
  assert.deepEqual([file.leftovers.length, file.endedAt, file.shared], [3, ASKS_SINCE - 1, []]);
});

const rows = (reason: string, ...places: string[]): string => `| Row | Cause |\n|---|---|\n${places.map((place) => `| ${place} | ${reason} |`).join("\n")}`;

test("HEY-720: rows that are right, as A11-1027 wrote them, are saved as explained and raise nothing", async () => {
  const board = boardOf([finished("T-1")], { "T-1": rows(String.raw`agree \| agree`, "a", "b", "c") });
  await board.sync();
  const file = board.saved("T-1") as LeftoversFile;
  assert.deepEqual([file.leftovers.map(({ reason, open }) => [reason, open]), file.shared.length], [Array.from({ length: 3 }, () => ["agree | agree", false]), 1]);
  assert.deepEqual(questionsOf([file], NO_MARKS), []);
});

test("HEY-720: a ticket merged at that minute raises a question", async () => {
  const board = boardOf([finished("T-1")], ABC);
  await board.sync();
  assert.equal(questionsOf([board.saved("T-1") as LeftoversFile], NO_MARKS).length, 1);
});

test("HEY-720: three old siblings' places and one new place raise none", async () => {
  const old = { finishedAt: ASKS_SINCE - 1 };
  const board = boardOf([finished("T-1", old), finished("T-2", old), finished("T-3", old), finished("T-4")], { "T-1": table("a"), "T-2": table("b"), "T-3": table("c"), "T-4": table("d") });
  await board.sync();
  assert.deepEqual(board.saved("T-4")?.shared, []);
});

test("HEY-720: a file that says no end raises nothing, whatever it holds as shared", async () => {
  const board = boardOf([finished("T-1")], ABC);
  await board.sync();
  const file = { ...(board.saved("T-1") as LeftoversFile), endedAt: undefined };
  assert.equal(file.shared.length, 1);
  assert.deepEqual(questionsOf([file], NO_MARKS), []);
});

test("HEY-720: the merge's time says when a ticket ended, not when its run finished", async () => {
  const entries = [finished("T-1", { finishedAt: ASKS_SINCE })];
  const board = boardOf(entries, ABC);
  const merged = { kind: "merged", url: pullOf("T-1"), at: ASKS_SINCE, mergedAt: new Date(ASKS_SINCE - 1).toISOString() };
  await syncSiblingResults({ ...board.context, store: { get: () => ({ entries, runLog: { "T-1": [merged] } }) } } as unknown as PoolContext);
  assert.equal(board.saved("T-1")?.endedAt, ASKS_SINCE - 1);
});

test("HEY-720: a run that says no end at all is saved with none, and one whose end is no number is named as unread", async () => {
  const board = boardOf([finished("T-1", { finishedAt: undefined })], ABC);
  await board.sync();
  assert.equal(Object.hasOwn(board.saved("T-1") as LeftoversFile, "endedAt"), false);
  const path = leftoversPath(board.stateDir, "T-1");
  writeFileSync(path, readFileSync(path, "utf8").replace('"v": 1,', '"v": 1, "endedAt": "then",'));
  const { unread } = await readAllLeftovers(board.stateDir);
  assert.equal(unread.length, 1);
});

test("HEY-720: a ticket read again keeps what its file held while it said no end", async () => {
  const entries = [finished("T-1")];
  const board = boardOf(entries, { "T-1": table("a", "b", "c"), "T-2": table("d"), "T-3": table("e") });
  await board.sync();
  const old = { ...(board.saved("T-1") as LeftoversFile), endedAt: undefined };
  writeFileSync(leftoversPath(board.stateDir, "T-1"), JSON.stringify(old));
  const readAgain = async (...keys: string[]) => {
    const prs = keys.map((key) => ({ repo: "o/app", url: pullOf(key) }));
    entries[0] = finished("T-1", { outcome: { kind: "ready-pr", prs }, pullStates: Object.fromEntries(prs.map(({ url }) => [url, "merged"])) });
    await syncSiblingResults({ ...board.context });
    return board.saved("T-1") as LeftoversFile;
  };
  const again = await readAgain("T-1", "T-2");
  assert.deepEqual(again.earlier, { at: old.at, shared: old.shared });
  const onceMore = await readAgain("T-1", "T-2", "T-3");
  assert.deepEqual(onceMore.earlier, again.earlier);
});

test("HEY-720: a file whose earlier reasons are not as the board writes them is named as unread", async () => {
  const board = boardOf([finished("T-1")], { "T-1": table("a") });
  await board.sync();
  writeFileSync(leftoversPath(board.stateDir, "T-1"), JSON.stringify({ ...board.saved("T-1"), earlier: { at: 1 } }));
  const { unread } = await readAllLeftovers(board.stateDir);
  assert.equal(unread.length, 1);
});

test("HEY-720: the board first asked at 03:41 on 2 January 2027, and a ticket that ended a second before raises nothing", async () => {
  const board = boardOf([finished("T-1", { finishedAt: Date.parse("2027-01-02T03:40:59Z") })], ABC);
  await board.sync();
  assert.deepEqual(board.saved("T-1")?.shared, []);
  assert.equal(ASKS_SINCE, Date.parse("2027-01-02T03:41:00Z"));
});
