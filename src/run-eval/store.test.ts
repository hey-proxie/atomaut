// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- files in a temporary directory
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { loadRun, parseRef, runFileName, setNameOf, storeRun } from "./store.ts";
import type { RunOptions, StoredRun } from "./store.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";

const SHA_A = "0d450e9".padEnd(40, "1");
const SHA_B = "0d450ea".padEnd(40, "2");
const run = (sha: string, { key, dirty = false }: RunOptions = {}): StoredRun => ({ v: 1, set: "first", sha, dirty, key: key ?? null, model: "opus", effort: "high", at: 1, stopped: null, results: [] });

test("a set's results folder is named by the set, without its path or .json, and a run's file by its sha and key", () => {
  assert.equal(setNameOf("first"), "first");
  assert.equal(setNameOf("./evals/sets/first.json"), "first");
  assert.equal(runFileName({ sha: SHA_A, dirty: false }, null), `${SHA_A}.json`);
  assert.equal(runFileName({ sha: SHA_A, dirty: false }, { name: "tickets.drafts", on: false }), `${SHA_A}@tickets.drafts=off.json`);
  assert.equal(runFileName({ sha: SHA_A, dirty: true }, { name: "tickets.drafts", on: true }), `${SHA_A}-dirty@tickets.drafts=on.json`);
});

test("a stored run is read back by its sha's start, and a key's run only by naming its key", () => {
  const directory = temporaryDirectory("run-eval-store-");
  const path = storeRun(directory, run(SHA_A));
  storeRun(directory, run(SHA_A, { key: { name: "tickets.drafts", on: true } }));
  assert.equal(path, join(directory, "first", `${SHA_A}.json`));
  assert.deepEqual(readdirSync(join(directory, "first")).toSorted(compareCodeUnits), [`${SHA_A}.json`, `${SHA_A}@tickets.drafts=on.json`], "no partial file is left behind");
  assert.deepEqual(loadRun(directory, "first", "0d450e9"), run(SHA_A));
  assert.deepEqual(loadRun(directory, "first", "0d450e9@tickets.drafts=on").key, { name: "tickets.drafts", on: true });
  assert.throws(() => loadRun(directory, "first", "0d450e9@tickets.drafts=off"), /no stored run of first is 0d450e9@tickets\.drafts=off \(stored: /);
});

test("a ref that matches two runs, none, or is not a ref is refused naming what it found", () => {
  const directory = temporaryDirectory("run-eval-store-");
  storeRun(directory, run(SHA_A));
  storeRun(directory, run(SHA_B));
  assert.throws(() => loadRun(directory, "first", "0d450e"), /0d450e names 2 stored runs of first: .*; give more of the sha/);
  assert.equal(loadRun(directory, "first", "0d450ea").sha, SHA_B);
  assert.throws(() => loadRun(directory, "other", "0d450e9"), /no stored run of other is 0d450e9 \(stored: none\)/);
  assert.equal(parseRef("main"), null);
  assert.equal(parseRef("0d4"), null, "a ref of fewer than four characters matches too much");
  assert.deepEqual(parseRef("0d450e9@tickets.drafts=on"), { sha: "0d450e9", dirty: false, key: "tickets.drafts=on" });
  assert.deepEqual(parseRef("0D450E9-dirty"), { sha: "0d450e9", dirty: true, key: null }, "a sha typed in capitals is read in lower case");
  assert.equal(existsSync(join(directory, "other")), false, "reading makes no folder");
});

test("a run with uncommitted changes is stored apart from the clean run at its sha, and read only as -dirty", () => {
  const directory = temporaryDirectory("run-eval-store-");
  const clean = storeRun(directory, run(SHA_A));
  const dirty = storeRun(directory, run(SHA_A, { dirty: true }));
  assert.notEqual(dirty, clean);
  assert.equal(loadRun(directory, "first", "0d450e9").dirty, false);
  assert.equal(loadRun(directory, "first", "0d450e9-dirty").dirty, true);
});
