/** HEY-565: each report selects the kinds and the span it counts, and no more, so what it parses does not grow with the rest of the store */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { heldForNamed, storedOfGithub } from "../github-reads/trace-github-reading.ts";
import { openTraceIndex } from "../store.ts";
import type { TraceEvent } from "./event-types.ts";
import { costEvents, spendEvents, wakeCacheEvents, wakeOutcomeEvents } from "./report-queries.ts";

const SPAN = { from: 50, to: 150 };
const KINDS = ["turn", "wake", "compaction", "filed", "merged", "closed", "labeled", "gh_call"];
const TIMES = [10, 100, 200];

/** A store with one event of every kind before, inside and after `SPAN`, each named `<kind>:<time>`. */
function everyKindStore(): string {
  const store = join(temporaryDirectory("report-selections-"), "events.ndjson");
  const events = TIMES.flatMap((at) => KINDS.map((kind) => ({ id: `${kind}:${at}`, kind, at, source: "transcript", session: "worker-9001", row: 9001, pr: null, repo: null })));
  writeFileSync(store, events.map((event) => `${JSON.stringify(event)}\n`).join(""));
  openTraceIndex(store).close();
  return store;
}

const byName = (names: string[]) => names.toSorted((a, b) => a.localeCompare(b));
const ids = (events: TraceEvent[]) => byName(events.map((event) => event.id));
const of = (kinds: string[], times: number[]) => byName(kinds.flatMap((kind) => times.map((at) => `${kind}:${at}`)));

test("`cost` selects the turns since `--since`, and every turn without it", () => {
  const store = everyKindStore();
  assert.deepEqual(ids(costEvents(store, SPAN.from).events), of(["turn"], [100, 200]));
  assert.deepEqual(ids(costEvents(store, null).events), of(["turn"], TIMES));
});

test("`manager-spend` selects the turns and wakes of its day", () => {
  const store = everyKindStore();
  assert.deepEqual(ids(spendEvents(store, SPAN).events), of(["turn", "wake"], [100]));
});

test("the wake cache selects turns, wakes and compactions of any time, and the wake outcomes the window's wakes", () => {
  using index = openTraceIndex(everyKindStore());
  assert.deepEqual(ids(wakeCacheEvents(index)), of(["turn", "wake", "compaction"], TIMES));
  assert.deepEqual(ids(wakeOutcomeEvents(index, SPAN)), of(["wake"], [100]));
});

test("the GitHub reading selects what settles a subject, and for the named ones the wakes since the window's start", () => {
  using index = openTraceIndex(everyKindStore());
  const settled = of(["filed", "merged", "closed"], TIMES);
  assert.deepEqual(ids(storedOfGithub(index)), settled);
  assert.deepEqual(ids(heldForNamed(index, SPAN.from)), byName([...settled, ...of(["wake"], [100, 200])]));
});
