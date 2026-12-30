import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { lines, message, order, results, SHELL, step, T0 } from "./growth.test.support.ts";
import { DEFINITIONS, parseArguments, readGrowth } from "./growth-program.ts";
import { NOT_DERIVABLE, START_OF_WINDOW, UNPARSED } from "./growth-program/labels.ts";
import { messagesOf } from "./growth-program/messages.ts";
import { renderGrowth } from "./growth-program/render.ts";
import { requestsOf } from "./growth-program/requests.ts";
import { summarise } from "./growth-program/summary.ts";
import { byId,WORKER } from "./growth-shared.test.support.ts";

test("a message written once per content block is one request, and its last block's usage is the one read", () => {
  const split = lines([order(0), ...message(1, { id: "a", read: 0, tools: ["Read"], blocks: 3 }), results(2), ...step(3, { id: "b", read: 70 })]);
  const requests = requestsOf(split, "worker-9");
  assert.equal(requests.length, 2);
  assert.equal(requests[1].growth, 70);
  assert.equal(messagesOf([]).length, 0);
});

test("sidechain requests are their own thread: not between the parent's, and not counted into its growth", () => {
  const withSide = lines([
    order(0),
    ...step(1, { id: "m0", read: 0, tools: ["Agent"] }),
    ...step(1.2, { id: "s0", read: 0, tools: ["Read"], sidechain: true }),
    ...step(1.4, { id: "s1", read: 90_000, tools: ["Read"], sidechain: true }),
    ...step(2, { id: "m1", read: 100, tools: ["Bash"] }),
    ...step(2.2, { id: "s2", read: 95_000, sidechain: true }),
    ...step(3, { id: "m2", read: 150, tools: ["Bash"] }),
    ...step(4, { id: "m3", read: 170 }),
  ]);
  const requests = requestsOf(withSide, "worker-9");
  const requestsById = byId(requests);
  assert.deepEqual([requestsById.m1.growth, requestsById.m2.growth, requestsById.m3.growth], [100, 50, 20]);
  assert.deepEqual([requestsById.m1.tool, requestsById.m2.tool, requestsById.m3.tool], [START_OF_WINDOW, "Agent", "Bash"]);
  assert.deepEqual([requestsById.s0.growth, requestsById.s0.reason, requestsById.s1.growth, requestsById.s2.growth], [null, NOT_DERIVABLE.FIRST, 90_000, 5000]);
  assert.equal(requestsById.s1.thread, "side");
  const summary = summarise(requests);
  assert.equal(summary.sidechainRequests, 3);
  assert.equal(summary.tokens, 100 + 50 + 20);
  const without = requestsOf(lines([order(0), ...step(1, { id: "m0", read: 0, tools: ["Agent"] }), ...step(2, { id: "m1", read: 100, tools: ["Bash"] }), ...step(3, { id: "m2", read: 150, tools: ["Bash"] }), ...step(4, { id: "m3", read: 170 })]), "worker-9");
  assert.deepEqual(without.map((request) => request.growth), [requestsById.m0, requestsById.m1, requestsById.m2, requestsById.m3].map((request) => request.growth));
});

test("a table is a share of what could be read, and says how much that was", () => {
  const summary = summarise(requestsOf(WORKER, "worker-9"));
  assert.equal(summary.requests, 5);
  assert.equal(summary.read, 4);
  assert.equal(summary.tokens, 410);
  assert.equal(summary.coverage, 4 / 5);
  assert.deepEqual(summary.notDerivable, { first: 1 });
  assert.deepEqual(summary.byTool.map(({ name, tokens }) => [name, tokens]), [["Bash", 250], [START_OF_WINDOW, 100], ["Read", 50], ["Grep", 10]]);
  const totalShare = summary.byTool.reduce((sum, row) => sum + row.share, 0);
  assert.equal(totalShare.toFixed(9), "1.000000000");
  assert.equal(summary.bySession.length, 1);
  assert.equal(summary.bySession[0].name, "worker-9");
  const onlyRecords = lines([order(0), ...step(1, { id: "only", read: 10, tools: ["Read"] })]);
  const none = summarise(requestsOf(onlyRecords, "worker-9"));
  assert.deepEqual([none.tokens, none.byTool.length, none.coverage], [0, 0, 0]);
});

test("reading a directory: the window and the seat filter select requests, and the request before the window still anchors the first one in it", () => {
  const root = mkdtempSync(join(tmpdir(), "growth-"));
  try {
    writeSeatTranscripts(join(root, "-home-agent-repos-wt-9"));
    assertWindowAndSeatSelect(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function writeSeatTranscripts(project: string) {
  mkdirSync(project);
  writeFileSync(join(project, "w.jsonl"), WORKER);
  writeFileSync(join(project, "c.jsonl"), lines([order(0, "ceo"), ...step(1, { id: "c0", read: 0, tools: ["Read"] }), ...step(2, { id: "c1", read: 500 })]));
  writeFileSync(join(project, "old.jsonl"), WORKER);
  utimesSync(join(project, "old.jsonl"), new Date(T0 - 10 * 86_400_000), new Date(T0 - 10 * 86_400_000));
}

/**
 * The window's end is exclusive, so m4 at +5s is left out, and a transcript last written before the window is not read. m1, before the window, is what m2 is differenced against.
 * @param root the temporary directory holding the transcripts
 */
function assertWindowAndSeatSelect(root: string) {
  const query = { from: T0 + 3000, to: T0 + 5000, root, sessions: "^worker-[0-9]+$" };
  const { requests, transcripts } = readGrowth(query);
  assert.deepEqual(requests.map((request) => request.id), ["m2", "m3"]);
  assert.equal(requests[0].growth, 50);
  assert.equal(transcripts, 1);
  assert.equal(readGrowth({ ...query, sessions: "^ceo$" }).transcripts, 1);
}

test("the arguments name a window and refuse an empty or backwards one", () => {
  assert.deepEqual(parseArguments(["--from=2026-10-01T00:00:00Z", "--to=2026-10-02T00:00:00Z", "--root=/x"]),
    { from: Date.parse("2026-10-01T00:00:00Z"), to: Date.parse("2026-10-02T00:00:00Z"), root: "/x", sessions: "^worker-[0-9]+$" });
  assert.throws(() => parseArguments(["--to=2026-10-02T00:00:00Z"]), /--from and --to/);
  assert.throws(() => parseArguments(["--from=2026-10-02T00:00:00Z", "--to=2026-10-01T00:00:00Z"]), /from < to/);
});

test("the report names its window, its population and what it could not read", () => {
  const text = renderGrowth(summarise(requestsOf(WORKER, "worker-9")), { from: T0, to: T0 + 86_400_000, root: "/r", sessions: "^worker-[0-9]+$", transcripts: 1 });
  assert.match(text, /Window 2026-10-05T00:00:00\.000Z to 2026-10-06T00:00:00\.000Z/);
  assert.match(text, /5 main-thread requests; growth was derivable for 4 \(80\.0%\) and totals 410 tokens\. Not derivable: first 1\./);
  assert.match(text, /\| Bash \| 1 \| 250 \| 61\.0% \| 250 \|/);
  assert.ok(DEFINITIONS.some((definition) => definition.includes("never 0")));
});

const sum = <Field extends string>(rows: readonly Record<Field, number>[], field: Field) => rows.reduce((total, row) => total + row[field], 0);

test("--by-command splits the Bash row, and its rows SUM to the Bash line of the table over the same requests", () => {
  const requests = requestsOf(SHELL, "worker-9");
  const summary = summarise(requests);
  const bash = summary.byTool.find((row) => row.name === "Bash");
  assert.equal(sum(summary.byCommand, "tokens"), bash.tokens);
  assert.equal(sum(summary.byCommand, "requests"), bash.requests);
  assert.equal(summary.bashTokens, bash.tokens);
  const named = Object.fromEntries(summary.byCommand.map((row) => [row.name, row.requests]));
  assert.deepEqual(named, { "git status": 2, "gh issue": 1, "gh pr": 1, grep: 1, "git log": 1, sed: 1, [UNPARSED]: 1, "git diff": 1, ls: 2 });
  assert.equal(sum(summary.byCommand, "share").toFixed(9), "1.000000000");
  const lossy = { ...summary, byCommand: summary.byCommand.slice(1) };
  assert.notEqual(sum(lossy.byCommand, "tokens"), bash.tokens);
  assert.match(renderGrowth(lossy, { from: T0, to: T0 + 86_400_000, root: "/r", sessions: "x", transcripts: 1, byCommand: true }), /NOT EQUAL/);
  assert.match(renderGrowth(summary, { from: T0, to: T0 + 86_400_000, root: "/r", sessions: "x", transcripts: 1, byCommand: true }), /: EQUAL\./);
});

test("without --by-command the printed table is the one it always was; with it, the same text plus the Bash section", () => {
  const summary = summarise(requestsOf(WORKER, "worker-9"));
  const reading = { from: T0, to: T0 + 86_400_000, root: "/r", sessions: "^worker-[0-9]+$", transcripts: 1 };
  const plain = renderGrowth(summary, reading);
  assert.doesNotMatch(plain, /Bash by command/);
  const split = renderGrowth(summary, { ...reading, byCommand: true });
  assert.match(split, /## Bash by command/);
  assert.equal(split.replace(/## Bash by command[\s\S]*?(?=## By session)/, ""), plain);
});
