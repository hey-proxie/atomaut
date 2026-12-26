/** no-token: none -- the board's files in a temporary directory; nothing is spawned */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { saveQueue } from "./queue.ts";
import { openQueueFiles } from "./files.ts";
import { queueOf, withFields } from "./queue-fixture.ts";

const LIVE = 22;
const TICKETS = 620;
const KIB = 1024;

/** A string of `bytes` bytes, for a ticket description. */
const text = (bytes: number): string => "x".repeat(bytes);

/** A queue the size of the a11ign board's on 2026-12-22: 620 runs of which 22 are not finished, with 6.6 MB of runs, 3.2 MB of CI and 1.1 MB of logs. */
function a11ignSized(): Queue {
  const queue = queueOf(...Array.from({ length: TICKETS }, (_, n) => `NBF-${n}`));
  const keys = queue.entries.map(({ ticket }) => ticket.key);
  const entries = queue.entries.map((entry, n): Entry => ({ ...entry, phase: n < TICKETS - LIVE ? "finished" : "queued", ticket: { ...entry.ticket, description: text(10 * KIB) } }));
  const job = { labels: [text(100)], startedAt: "2026-12-22T10:00:00Z", completedAt: "2026-12-22T10:01:00Z" };
  const runs = { 1: { id: 1, headSha: "a", createdAt: "2026-12-22T10:00:00Z", status: "completed" as const, jobs: Array.from({ length: 45 }, () => job) } };
  return { ...queue, entries, runLog: Object.fromEntries(keys.map((key) => [key, [{ at: 1, kind: "needs-you", reason: text(1_800) }]])), ciSpend: Object.fromEntries(keys.slice(0, 396).map((key) => [key, { runs, readAt: 1 }])) };
}

/** What this process has asked the system to write, in bytes. */
const written = (): number => Number(/^wchar: (\d+)$/m.exec(readFileSync("/proc/self/io", "utf8"))?.[1]);

test("HEY-274: on a board of the a11ign host's size a save of one ticket's CI, phase or log writes under 300 kB, and `queue.json` stays under 1 MB", { skip: process.platform !== "linux" && "it reads /proc" }, () => {
  const path = join(temporaryDirectory("queue-size-"), "queue.json");
  const queue = a11ignSized();
  saveQueue(path, queue);
  assert.ok(readFileSync(path).length > 10_000 * KIB, "the queue is the size it was measured at");
  const files = openQueueFiles({ path, max: 3, log: () => undefined });
  const start = files.queue;
  const saves: readonly (readonly [string, Queue])[] = [
    ["one CI reading", { ...start, ciSpend: { ...start.ciSpend, "NBF-1": { runs: {}, readAt: 2 } } }],
    ["one phase", withFields(start, "NBF-619", { phase: "running" })],
    ["one log event", { ...start, runLog: { ...start.runLog, "NBF-1": [{ at: 2, kind: "dismissed" }] } }],
  ];
  const cost = (next: Queue): number => {
    const before = written();
    files.save(next);
    return written() - before;
  };
  assert.deepEqual(saves.map(([what, next]) => [what, cost(next)] as const).filter(([, bytes]) => bytes >= 300 * KIB), []);
  assert.ok(readFileSync(path).length < 1000 * KIB);
});
