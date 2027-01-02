/** The overlap rule's answers over a generated board are the ones recorded from before they were remembered (HEY-716). */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { overlapHits, overlapWait } from "../board-view/file-holds/overlap-hold.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { overlapApiOf } from "./api.ts";
import { generatedQueue } from "./generated-board.test.support.ts";
import { answersOf } from "./readers.ts";

/** Recorded by `answersOf` from `main` at 276211f8a1, before the change. */
const RECORDED = JSON.parse(readFileSync(new URL("answers.json", import.meta.url), "utf8")) as Record<string, string>;

const hashesOf = (answers: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(answers).map(([name, text]) => [name, createHash("sha256").update(text).digest("hex").slice(0, 16)]));

test("every answer over the generated board is the one from before", async () => {
  const api = await overlapApiOf(join(import.meta.dirname, "..", "..", ".."));
  const answers = answersOf(api, generatedQueue());
  assert.deepEqual(hashesOf(answers), RECORDED);
});

test("a changed run gets its new answer, and the others keep theirs", () => {
  const { entries } = generatedQueue();
  const queued = entries.filter((entry) => entry.phase === "queued");
  const [changed, ...others] = queued.filter((entry) => overlapWait(entry, entries) !== null);
  const before = others.map((entry) => overlapWait(entry, entries));
  const moved: Entry = { ...changed, paths: ["nowhere:src/alone.ts"], projectRepo: "nowhere" };
  const next = entries.map((entry) => (entry === changed ? moved : entry));
  assert.equal(overlapWait(moved, next), null);
  assert.deepEqual(overlapHits(moved, next), []);
  assert.deepEqual(others.map((entry) => overlapWait(entry, next)), before);
});

test("a list without the holding runs holds nothing, and the whole list still does", () => {
  const { entries } = generatedQueue();
  const waiting = entries.find((entry) => entry.phase === "queued" && overlapWait(entry, entries) !== null) as Entry;
  const none = entries.filter((entry) => entry.phase !== "running" && entry.phase !== "finished");
  assert.equal(overlapWait(waiting, none), null);
  assert.notEqual(overlapWait(waiting, entries), null);
});
