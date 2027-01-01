/** HEY-655: what a holder that named no cores is told of giving them back */
import assert from "node:assert/strict";
import { test } from "node:test";

import { givesBackWords } from "./share-words.ts";

const ASK = { pid: 1, name: "verify" };

test("HEY-655: a run that named no cores is told which kinds give them back and which keep them", () => {
  assert.deepEqual([givesBackWords(ASK), givesBackWords({ ...ASK, detached: true }), givesBackWords({ ...ASK, runsBreakCheck: true })], [
    "budget: no --jobs named, so cores may go back to an ask that waits; --jobs keeps them, and so do budget acquire and a command that runs break-check",
    "budget: these cores are kept until release: a lease of budget acquire gives none back to an ask that waits",
    "budget: these cores are kept: a command that runs break-check gives none back to an ask that waits",
  ]);
});

test("HEY-655: one that named its cores, a single process and a suite are told nothing of it", () => {
  assert.deepEqual([{ jobs: 3 }, { minJobs: 1 }, { single: true }, { suite: true }].map((over) => givesBackWords({ ...ASK, ...over })), [null, null, null, null]);
});
