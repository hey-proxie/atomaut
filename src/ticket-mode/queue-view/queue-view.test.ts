import assert from "node:assert/strict";
import { request } from "node:http";
import { after, test } from "node:test";
import { gunzipSync } from "node:zlib";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { cutListNote, overlapWait } from "../board-view/file-holds/overlap-hold.ts";
import { footprintOf } from "../board-view/file-holds/overlap-hold/claims.ts";
import { shownStatus } from "../board-view/pull-status-and-notes/shown-status.ts";
import { stackedOn, waitsOn } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { waitNote } from "../board-view/pull-status-and-notes/waits-text.ts";
import { reasonOf } from "../board-view/run-reason.ts";
import { readoptNote } from "../board-view/run-view/readopt-note.ts";
import { learnsLine, ticketChangeLine } from "../board-view/run-view/ticket-change.ts";
import { currentStepOf } from "../board-view/steps/plan-steps.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { unlistedPulls } from "./board-view.ts";
import { LIST_FIELDS, listEntry, type QueueView, queueView, shownEntry } from "./queue-view.ts";
import type { HoldsPathsEntry, PackedOptions, QueueEntryView, ReadResult } from "./queue-view.types.ts";
import { hostShapedQueue, serveBoard } from "./queue-view-fixture.ts";

/**
 * What a client sends the instance: the key and the host the instance answers to, as the page's service does, and `Accept-Encoding: gzip` unless `packed` is false.
 *
 * @param path the request path, such as `/api/queue`
 * @param options how the client asks for the answer
 * @param options.packed whether the client takes gzip, true unless the test says it does not
 */
function read(path: string, { packed = true }: PackedOptions = {}) {
  return new Promise<ReadResult>((done, fail) => {
    const headers = { host: served.host, "x-ticket-token": served.key, ...(packed && { "accept-encoding": "gzip" }) };
    request({ socketPath: served.socket, path, headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => { chunks.push(chunk); });
      response.on("end", () => {
        const wire = Buffer.concat(chunks);
        done({ status: response.statusCode ?? 0, encoding: response.headers["content-encoding"], wireBytes: wire.length, body: (response.headers["content-encoding"] === "gzip" ? gunzipSync(wire) : wire).toString("utf8") });
      });
    }).on("error", fail).end();
  });
}

const queue = { ...hostShapedQueue(), removals: { "A11-1": { at: 1, who: "a person" } } };
const served = await serveBoard({ queue });
const fullView = JSON.stringify({ ...queue, entries: queue.entries.map(shownEntry) });

test("A11-270: the queue read is the runs' list fields, a third of the full queue or less, and under 200 KB on the wire", async () => {
  const answer = await read("/api/queue");
  assert.equal(answer.status, 200);
  assert.equal(answer.encoding, "gzip", "the instance packs an answer this size for a client that takes gzip");
  assert.ok(answer.wireBytes < 200 * 1024, `the read is ${answer.wireBytes} bytes on the wire`);
  assert.ok(answer.body.length < fullView.length / 3, `the list is ${answer.body.length} bytes of JSON, the full queue ${fullView.length}`);
  const plain = await read("/api/queue", { packed: false });
  assert.equal(plain.encoding, undefined, "a client that does not take gzip is sent the text as it was");
  assert.equal(plain.body, answer.body, "and the same text");
});

test("A11-270: a run in the list has its ticket's key, title and address and no log; its description and the rest are in its full read", async () => {
  const listed = await read("/api/queue");
  const view = JSON.parse(listed.body) as QueueView;
  assert.equal(view.entries.length, queue.entries.length, "every run is listed");
  assert.equal("runLog" in view, false);
  assert.equal("removals" in view, false, "no page reads the removals, so the list does not send them");
  assert.deepEqual(view.openedPullLog, Object.fromEntries(Object.entries(queue.runLog ?? {}).flatMap(([key, events]) => { const opened = events.filter(({ kind }) => kind === "pr-opened"); return opened.length === 0 ? [] : [[key, opened]]; })), "the log is sent as far as the Runs page reads it: the events that opened a pull request");
  assert.ok(Object.keys(view.openedPullLog).length > 0 && Object.values(view.openedPullLog).every((events) => events.every(({ kind }) => kind === "pr-opened")));
  const first = view.entries[0];
  assert.deepEqual(Object.keys(first.ticket).toSorted(compareCodeUnits), ["branch", "key", "title", "url"]);
  for (const entry of view.entries) for (const field of Object.keys(entry)) assert.ok(([...LIST_FIELDS, "ci"] as string[]).includes(field), `${entry.ticket.key} sends ${field}`);
  assert.equal(view.entries.some((entry) => "feedback" in entry || "plannedSteps" in entry || "session" in entry), false, "what only a run's own page draws is not listed");
});

test("A11-270: a run's full read is its whole entry with its log, a ticket the queue holds no run of is a 404, and a write to the path is no route", async () => {
  const key = queue.entries[3].ticket.key;
  const answer = await read(`/api/queue/${key}`);
  assert.equal(answer.status, 200);
  const full = JSON.parse(answer.body) as QueueEntryView;
  assert.deepEqual(full.entry, structuredClone(shownEntry(queue.entries[3])), "the entry is the one the queue holds, without the copies of its ticket the board keeps to tell a change by");
  assert.equal(full.entry.ticket.description, queue.entries[3].ticket.description);
  assert.deepEqual(full.runLog, queue.runLog?.[key]);
  const missing = await read("/api/queue/A11-99999");
  assert.equal(missing.status, 404);
  const extra = await read("/api/queue/A11-1%2Fextra");
  assert.equal(extra.status, 404, "an encoded slash is no key");
});

test("HEY-15: a run's merge note is sent in the list, so its card reads Needs you with the note, as the board means it to", () => {
  const noted = { ...queue.entries[0], mergeNote: "approved for an hour, and nothing merges it" } as Entry;
  assert.equal(listEntry(noted).mergeNote, "approved for an hour, and nothing merges it");
});

test("A11-558: a run's generated files are sent in the list, so the page's overlap hold counts what the board's does", () => {
  const stamped = { ...queue.entries[0], generated: ["atomaut:eslint-suppressions.json"] } as Entry;
  assert.deepEqual(listEntry(stamped).generated, ["atomaut:eslint-suppressions.json"]);
});

test("A11-270: a run that holds and contests no path sends none of the files it once did, and keeps which step it was on", () => {
  const settled = queue.entries.find((entry) => entry.phase === "finished" && entry.trackerState === "completed") as Entry;
  assert.ok(settled.paths !== undefined && settled.pullFiles !== undefined, "the fixture's settled run has files");
  const sent = listEntry(settled);
  assert.equal("paths" in sent || "pullFiles" in sent, false);
  assert.equal(currentStepOf(sent), currentStepOf(settled), "the step it was on is told by stepPaths' keys, which stay");
  for (const phase of ["finished", "queued", "running"] as const) {
    const holder = queue.entries.find((entry) => entry.phase === phase && entry.trackerState !== "completed") as Entry;
    assert.deepEqual(filesSent(holder), [holder.paths, holder.pullFiles, holder.stepPaths], `a ${phase} run on an open ticket keeps its files`);
  }
});

function filesSent(entry: Entry): unknown[] {
  const kept = listEntry(entry);
  return [kept.paths, kept.pullFiles, kept.stepPaths];
}

test("A11-270: what a queued run learns from is sent for a queued run alone, and what a blocker's pull requests declared for a run with a blocker not completed", () => {
  const queued = queue.entries.find((entry) => entry.phase === "queued") as Entry;
  const open = queue.entries.find((entry) => entry.phase === "running") as Entry;
  assert.ok(listEntry(queued).learned !== undefined && listEntry(open).learned === undefined);
  assert.equal(listEntry(queued).blockersDeclared, undefined, "every blocker of the fixture's run is completed, so nothing looks at what they declared");
  const waiting = { ...queued, blockers: [{ key: "A11-1", state: "started", status: "In Progress", pulls: {} }] } as Entry;
  assert.deepEqual(listEntry(waiting).blockersDeclared, waiting.blockersDeclared);
});

/**
 * Whether a run's files are read: it is queued or live, or its ticket is still open (`holds`, `contested`).
 *
 * @param entry the run
 * @param entry.phase where the run is: queued, running or finished
 * @param entry.trackerState the state of the run's ticket in the tracker
 */
const isHoldingPaths = (entry: HoldsPathsEntry): boolean => entry.phase !== "finished" || entry.trackerState !== "completed";

test("A11-270: the rows the pages word are the same from the list as from the full queue", () => {
  const view = queueView({ store: { get: () => queue }, pool: {}, update: () => ({ version: null, note: null, next: null }), settings: { ciBudgetMinutes: 0, stateDir: served.dir } } as unknown as Parameters<typeof queueView>[0]);
  const wordings = (entries: readonly Parameters<typeof shownStatus>[0][]) => entries.map((entry) => ({
    status: shownStatus(entry, undefined, entries), waits: waitsOn(entry, entries), stacked: stackedOn(entry, entries), wait: waitNote(entry, entries), overlap: overlapWait(entry, entries), cut: cutListNote(entry, entries),
    footprint: isHoldingPaths(entry) ? footprintOf(entry) : null, reason: reasonOf(entry, queue.entries[0].queuedAt + 1e9).line, learns: learnsLine(entry), change: ticketChangeLine(entry), readopted: readoptNote(entry), step: currentStepOf(entry),
  }));
  const fromList = wordings(view.entries);
  assert.deepEqual(fromList, wordings(queue.entries.map(shownEntry)));
  const reviews = { "https://github.com/a11ign/agent-org/pull/1246": "approved", "https://github.com/a11ign/agent-org/pull/1247": "approved", "https://github.com/a11ign/agent-org/pull/9": "approved" };
  const unlisted = unlistedPulls(view.entries, reviews, view.openedPullLog);
  assert.deepEqual(unlisted, unlistedPulls(queue.entries, reviews, queue.runLog), "the pull requests no run lists are the same from the list as from the full log");
  assert.deepEqual(unlisted.map(({ url }) => url.split("/").at(-1)), ["1247", "9"]);
  assert.ok(fromList.some((row) => row.wait !== null) && fromList.some((row) => row.learns !== null) && fromList.some((row) => row.readopted !== null) && fromList.some((row) => row.change !== null), "the fixture draws every kind of line compared");
});

after(() => served.close());

test("A11-434: a run held on the spent allowance keeps its hold in the list, so the board reads it Waiting: allowance from the list as from the full queue", () => {
  const reset = Date.UTC(2026, 10, 13, 14, 0, 0);
  const held = { ticket: { key: "NBF-9", title: "t", url: "u", description: "" }, phase: "running", queuedAt: 0, startedAt: 0, workspace: "w9", pane: "w9:p1",
    allowance: { text: "You've hit your session limit · resets 2pm (UTC)", until: reset, since: reset - 3_600_000 } } as unknown as Entry;
  const listed = listEntry(held);
  assert.deepEqual(listed.allowance, held.allowance);
  assert.equal(shownStatus(listed as never, undefined), "waiting");
  assert.equal(reasonOf(listed as never, reset - 60_000).line, reasonOf(held as never, reset - 60_000).line);
  assert.match(String(reasonOf(listed as never, reset - 60_000).line), /^Waiting: allowance until /);
});

test("A11-497: the list sends a run's broken blockers, which its card and the cycle banner read, and a cycle round as its cycle's id alone, not the run it replaced", () => {
  const [first] = hostShapedQueue().entries;
  const broken = listEntry({ ...first, brokenBlockers: [{ key: "A11-2", reason: "goes first", since: 1 }] });
  assert.deepEqual(broken.brokenBlockers, [{ key: "A11-2", reason: "goes first", since: 1 }]);
  const round = listEntry({ ...first, cycleRound: { id: "A11-1,A11-2", sentence: "s", edges: [], before: first } });
  assert.deepEqual(round.cycleRound, { id: "A11-1,A11-2" });
});
