// @ts-check
/**
 * One empty value per type: a queue written by an older release holds `null` in some places and leaves others out. Both load to what they meant, and what this board writes, to disk and over HTTP, is the form that release reads.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { sendJsonFor } from "../board-routes/local-http.ts";
import type { RecordedAnswer } from "../board-routes/local-http.types.ts";
import type { Entry, Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { markMergedWith } from "../queue/run-log.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { isProjectRepositoryRead } from "../queue/ticket-reads/project-repository-read.ts";
import { openQueueFiles } from "./files.ts";
import { loadQueue, queueWriter, saveQueue } from "./queue.ts";
import { queueOf } from "./queue-fixture.ts";
import type { OlderForm } from "./written-form.test.types.ts";

const URL = "https://github.com/o/r/pull/1";
const NOT_SAID = { unreadable: "the code host did not say which commit merged it" };

/** The older queue, in a file of its own. */
function olderFile(): string {
  const path = join(temporaryDirectory("written-form-"), "queue.json");
  writeFileSync(path, JSON.stringify(olderQueue()));
  return path;
}

/** A queue as the release before wrote it: every fact once as `null` and once left out, and a run carried inside another. */
function olderQueue(): Record<string, unknown> {
  const [none, unread, named] = queueOf("NBF-1", "NBF-2", "NBF-3").entries;
  const withNulls = { ...none, ticket: { ...none.ticket, assignee: null, projectSummary: null }, plannedRepo: null, projectRepo: null };
  const carrier = { ...named, plannedRepo: "control", projectRepo: "control", talkFrom: withNulls, afterRound: withNulls, cycleRound: { id: "c", sentence: "s", edges: [], before: withNulls } };
  const merged = { kind: "merged", url: URL, at: 1 };
  const runLog = { "NBF-1": [{ ...merged, commit: null, mergedAt: null }], "NBF-2": [merged], "NBF-3": [{ ...merged, commit: "abc", mergedAt: "2026-12-01T00:00:00Z" }] };
  const writers = present(queueWriter({ entries: [], max: 3, paused: true }, { id: "w", request: "r", mode: "quick", placement: "auto", form: {}, model: "opus", effort: "high" }, 0).writers, "the writer runs of the new queue");
  const tickets = [{ key: "A-1", url: null, inPick: null, project: null }, { key: "A-2", url: null, inPick: false }];
  return { entries: [withNulls, unread, carrier], max: 3, paused: true, runLog, writers: writers.map((run) => ({ ...run, tickets })) };
}

const mergedOf = (queue: Queue, key: string): RunEvent => present(queue.runLog, "the run log of the queue")[key][0];
const factsOf = ({ projectRepo, hasNoProjectRepo, plannedRepo }: Entry) => ({ projectRepo, hasNoProjectRepo, plannedRepo });

test("an older queue file's `null` project repository loads as read and none, and a missing one as not read", () => {
  const [none, unread, carrier] = loadQueue(olderFile(), 3).entries;
  assert.deepEqual([factsOf(none), factsOf(unread)], [{ projectRepo: undefined, hasNoProjectRepo: true, plannedRepo: undefined }, { projectRepo: undefined, hasNoProjectRepo: undefined, plannedRepo: undefined }]);
  assert.deepEqual([isProjectRepositoryRead(none), isProjectRepositoryRead(unread), isProjectRepositoryRead(carrier)], [true, false, true]);
  assert.deepEqual([carrier.talkFrom, carrier.afterRound, present(carrier.cycleRound, "the cycle round of the carrier entry").before].map((inside) => factsOf(inside as Entry).hasNoProjectRepo), [true, true, true], "and in the runs it carries");
  assert.deepEqual(["plannedRepo" in none, "assignee" in none.ticket, "projectSummary" in none.ticket], [false, false, false]);
});

test("an older queue file's `null` commit loads as one the host did not say, and a missing one as not read, so only that one is asked again", () => {
  const queue = loadQueue(olderFile(), 3);
  assert.deepEqual(mergedOf(queue, "NBF-1"), { kind: "merged", url: URL, at: 1, commit: NOT_SAID });
  assert.deepEqual(mergedOf(queue, "NBF-2"), { kind: "merged", url: URL, at: 1 });
  const marked = ["NBF-1", "NBF-2"].map((key) => mergedOf(markMergedWith(queue, { key, url: URL }, { commit: "def", mergedAt: null }), key));
  assert.deepEqual(marked.map((event) => (event.kind === "merged" ? event.commit : undefined)), [NOT_SAID, "def"]);
});

test("an older queue file's `project: null` on a writer's ticket loads as no project", () => {
  const [run] = loadQueue(olderFile(), 3).writers as readonly WriterRun[];
  assert.deepEqual(run.tickets, [{ key: "A-1", url: null, inPick: null }, { key: "A-2", url: null, inPick: false }]);
});

/** Asserts that `written` holds the two facts of each kind as the older release reads them. */
function assertOlderForm(written: OlderForm): void {
  const [none, unread, carrier] = written.entries;
  assert.deepEqual([none.projectRepo, "projectRepo" in unread, carrier.projectRepo], [null, false, "control"]);
  assert.deepEqual([carrier.talkFrom.projectRepo, carrier.afterRound.projectRepo, carrier.cycleRound.before.projectRepo], [null, null, null]);
  assert.equal(JSON.stringify(written).includes("hasNoProjectRepo"), false);
  assert.deepEqual(written.runLog["NBF-1"], [{ kind: "merged", url: URL, at: 1, commit: null, mergedAt: null }]);
  assert.deepEqual(written.runLog["NBF-2"], [{ kind: "merged", url: URL, at: 1 }]);
}

test("a queue written whole, as the export does for an older release, holds `null` where that release reads it, and leaves out what was not read", () => {
  const path = olderFile();
  saveQueue(path, loadQueue(path, 3));
  assertOlderForm(JSON.parse(readFileSync(path, "utf8")));
});

test("the database holds the older form too, and reads it back to the same queue", () => {
  const path = olderFile();
  const options = { path, max: 3, log: () => undefined };
  const moved = openQueueFiles(options).queue;
  const database = new DatabaseSync(join(path, "..", "board.db"), { readOnly: true });
  const rows = database.prepare("SELECT value FROM live_tickets UNION ALL SELECT value FROM run_log").all().map((row) => String(row.value)).join("\n");
  database.close();
  assert.deepEqual([rows.includes("\"projectRepo\":null"), rows.includes("\"commit\":null"), rows.includes("hasNoProjectRepo"), rows.includes("unreadable")], [true, true, false, false]);
  assert.deepEqual(openQueueFiles(options).queue, moved);
});

test("an answer over HTTP holds `null` where an older page or MCP server reads it", () => {
  const sent: RecordedAnswer = {};
  const response = { writeHead: () => undefined, end: (body: string) => { sent.body = body; } } as unknown as ServerResponse;
  sendJsonFor({ headers: {} }, response, { status: 200, value: loadQueue(olderFile(), 3) });
  assertOlderForm(JSON.parse(String(sent.body)));
});
