import assert from "node:assert/strict";
import { test } from "node:test";

import type { LedgerEntry } from "../../gh-ledger/index.types.ts";
import { pointFigures } from "./points.ts";
import { figuresOf, signalsOf, standing } from "./readings.ts";

const NOW = Date.parse("2027-01-01T18:00:00Z");
const RESET = Date.parse("2027-01-01T18:15:00Z");
const read = (left: number, over: Record<string, unknown> = {}) => ({ app: "atomaut-workers", pool: "graphql" as const, left, limit: 5000, resetsAt: RESET, ...over });
const unread = { app: "atomaut-workers", pool: "graphql" as const, left: null };
const signalsFor = (reading: Parameters<typeof standing>[1]) => signalsOf([standing(undefined, reading, NOW)]);

test("HEY-692: an allowance under 20% left is listed with its line, and one at exactly 20% is not", () => {
  assert.deepEqual(signalsFor(read(600)).map(({ kind, reason }) => [kind, reason]),
    [["github-allowance-low", "GitHub allowance low: atomaut-workers GraphQL, 12% left (600 of 5000), resets 18:15Z, so the board reads its lists every 15 minutes"]]);
  assert.equal(signalsFor(read(999)).length, 1);
  assert.deepEqual(signalsFor(read(1000)), []);
  assert.equal(signalsFor(read(10, { pool: "rest" }))[0].reason, "GitHub allowance low: atomaut-workers REST, 0% left (10 of 5000), resets 18:15Z");
});

test("HEY-692: an allowance that could not be read is said as not read, never as fine, and gives no figure", () => {
  const known = standing(undefined, unread, NOW);
  assert.deepEqual(signalsOf([known]).map(({ kind, reason }) => [kind, reason]), [["github-allowance-unread", "GitHub allowance not read: atomaut-workers GraphQL"]]);
  assert.deepEqual(figuresOf("agents", [known]), []);
});

test("HEY-692: of two counters of one App the one with the least left stands until its reset, and a failed read leaves it", () => {
  const low = standing(undefined, read(100), NOW);
  assert.equal(standing(low, read(4000, { resetsAt: RESET + 60_000 }), NOW + 1).left, 100);
  assert.equal(standing(low, unread, NOW + 1).left, 100);
  assert.equal(standing(low, read(4000), RESET).left, 4000);
  assert.equal(standing(low, unread, RESET).left, null);
});

test("HEY-692: each allowance read is four figures, by host, App and allowance", () => {
  const figures = figuresOf("agents", [standing(undefined, read(600), NOW), standing(undefined, read(2500, { app: "atomaut-scheduler", pool: "rest" }), NOW)]);
  assert.deepEqual(figures.slice(0, 4).map(({ labels, value }) => [labels.__name__, value]), [
    ["atomaut_github_allowance_left", 600], ["atomaut_github_allowance_limit", 5000], ["atomaut_github_allowance_left_percent", 12], ["atomaut_github_allowance_resets_at_seconds", RESET / 1000],
  ]);
  assert.deepEqual(figures[4].labels, { __name__: "atomaut_github_allowance_left", host: "agents", app: "atomaut-scheduler", pool: "rest" });
});

const line = (over: Partial<LedgerEntry>): LedgerEntry => ({ time: "2027-01-01T17:59:00Z", account: "workers", resource: "graphql", cost: 6, status: 0, command: "api graphql", workspace: "-", caller: "node /x/src/board.ts", ...over }) as LedgerEntry;

test("HEY-692: the points of the last hour are a figure for each caller and query of each account", () => {
  const figures = pointFigures("agents", [
    line({ query: "repository.pullRequests" }), line({ query: "repository.pullRequests" }), line({ query: "repository.pullRequest", cost: 1 }),
    line({ caller: "/bin/bash /home/x/.claude/shell-snapshots/snapshot-1.sh", cost: 3, account: "workers" }),
    line({ time: "2027-01-01T16:59:00Z", cost: 500 }), line({ resource: "core", cost: 40 }),
  ], NOW);
  assert.deepEqual(figures.map(({ labels, value }) => [labels.caller, labels.query, value]),
    [["board.ts", "repository.pullRequests", 12], ["(a session's shell)", "-", 3], ["board.ts", "repository.pullRequest", 1]]);
  assert.equal(figures[0].labels.account, "workers");
});

test("HEY-692: callers beyond the twentieth are summed as one, so a passing script adds no series", () => {
  const figures = pointFigures("agents", Array.from({ length: 23 }, (_, at) => line({ caller: `node /x/script-${at}.ts`, cost: 30 - at })), NOW);
  assert.equal(figures.length, 21);
  assert.deepEqual([figures[20].labels.caller, figures[20].value], ["other", 10 + 9 + 8]);
});
