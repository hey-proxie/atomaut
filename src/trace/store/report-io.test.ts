/** HEY-565: what a page reads of the store does not grow with the lines it has no use for, counted from `/proc/self/io` */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { openTraceIndex, readStore } from "../store.ts";
import type { TraceEvent } from "./event-types.ts";
import type { CountedWork } from "./ingest-io.types.ts";
import { eventsAbout, mapEvents } from "./report-queries.ts";

const MB = 1024 * 1024;
const UNRELATED = 60_000;
const READ_LIMIT = 4 * MB;
const skip = existsSync("/proc/self/io") ? false : "no /proc/self/io on this platform, so bytes read cannot be counted";

/** What this process has read so far, in bytes, whether or not the disk was touched. */
const bytesRead = () => Number(/^rchar: (\d+)/m.exec(readFileSync("/proc/self/io", "utf8"))?.[1]);

function readBy(work: CountedWork): number {
  const before = bytesRead();
  work();
  return bytesRead() - before;
}

const line = (event: Record<string, unknown>) => `${JSON.stringify({ source: "transcript", at: 1000, session: "worker-9001", row: null, pr: null, repo: null, ...event })}\n`;
const unrelated = (number: number) => line({ id: `gh-call:${number}`, kind: "gh_call", source: "gh-ledger", session: "gh-ledger", pad: "x".repeat(200) });

test("adding 60,000 unrelated `gh_call` lines adds less than 4 MB to what the map and a row page read", { skip }, () => {
  const store = join(temporaryDirectory("report-io-"), "events.ndjson");
  writeFileSync(store, [line({ id: "turn:1", kind: "turn", row: 9001 }), line({ id: "compaction:1", kind: "compaction", row: 9001 }), line({ id: "turn:2", kind: "turn", at: 2000, tokens: { input: 1 } })].join(""));
  const selections = () => {
    using index = openTraceIndex(store);
    assert.equal(mapEvents(index, { rows: [9001], prs: [5] }).length, 3, "positive control: the map's events are selected");
    assert.equal(eventsAbout(index, { rows: [9001], prs: [5] }).length, 2);
  };
  openTraceIndex(store).close();
  const small = readBy(selections);
  appendFileSync(store, Array.from({ length: UNRELATED }, (_, number) => unrelated(number)).join(""));
  openTraceIndex(store).close();
  const grown = readBy(selections);
  assert.ok(grown - small < READ_LIMIT, `the selections read ${grown - small} bytes more`);
  let whole: TraceEvent[] = [];
  const wholeRead = readBy(() => {
    whole = readStore(store);
  });
  assert.equal(whole.length, UNRELATED + 3);
  assert.ok(wholeRead > READ_LIMIT, "positive control: reading the store whole goes past the limit");
});
