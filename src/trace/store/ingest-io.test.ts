// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every transcript, ledger and store is a file this test writes; `ingestTranscripts` is the half of a run that never reaches GitHub
/** HEY-403: a run reads and writes in proportion to what is new, counted from `/proc/self/io` */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { ingestTranscripts } from "../trace.ts";
import { appendToStore, openStore, rewriteStore } from "../store.ts";
import type { TraceEvent } from "./event-types.ts";
import type { CountedWork } from "./ingest-io.types.ts";

const KB = 1024;
const MB = 1024 * KB;
const NEW_EVENTS = 100;
const STORED = 60_000;
const READ_LIMIT = NEW_EVENTS * 48 * KB + 4 * MB;
const WRITE_LIMIT = NEW_EVENTS * 32 * KB + 4 * MB;
const NOW = Date.parse("2026-10-04T12:00:00Z");
const skip = existsSync("/proc/self/io") ? false : "no /proc/self/io on this platform, so bytes read and written cannot be counted";

function movedBy(work: CountedWork) {
  const before = bytesMoved();
  work();
  const after = bytesMoved();
  return { read: after.read - before.read, written: after.written - before.written };
}

/** What this process has read and written so far, in bytes, whether or not the disk was touched. */
function bytesMoved() {
  const counted = new Map(readFileSync("/proc/self/io", "utf8").trim().split("\n").map((line) => line.split(": ") as [string, string]));
  return { read: Number(counted.get("rchar")), written: Number(counted.get("wchar")) };
}

const stored = (number: number) => ({ id: `gh-call:stored:${number}`, kind: "gh_call", source: "gh-ledger", at: NOW - 3_600_000 * 48 + number, session: "gh-ledger", row: null, pr: null, repo: null,
  cause: null, causeKey: null, wakeId: null, account: "a11ign-ai-workers", resource: "graphql", cost: 1, exit: 0, command: "issue view", workspace: "w1", script: "work-gate.ts", keyedBy: null, unkeyed: "script", pad: "x".repeat(80) });

const callLine = (second: number, session: string) => `${new Date(NOW - 600_000 + second * 1000).toISOString().replace(".000", "")}\ta11ign-ai-workers\tgraphql\t1\t0\tissue view\tw1\t/usr/bin/zsh -c gh\t${session}\n`;

function host() {
  const directory = temporaryDirectory("trace-io-");
  mkdirSync(join(directory, "projects", "p"), { recursive: true });
  const storePath = join(directory, "events.ndjson");
  writeFileSync(storePath, Array.from({ length: STORED }, (_, number) => `${JSON.stringify(stored(number))}\n`).join(""));
  const ledger = join(directory, "gh-calls.tsv");
  writeFileSync(ledger, "");
  const run = (now: number) => ingestTranscripts({ codexRoot: null, root: join(directory, "projects"), since: 0, ledger: [], rowRepo: "a11ign/a11ign", storePath, ghLedgers: [ledger], now, light: true }).report;
  return { storePath, ledger, run };
}

test("HEY-403: a light run, an hourly run and a run with corrections each read and write no more than a set multiple of the new events", { skip }, () => {
  const { storePath, ledger, run } = host();
  run(NOW);
  const newCalls = (first: number) => appendFileSync(ledger, Array.from({ length: NEW_EVENTS }, (_, number) => callLine(first + number, `session-${first}`)).join(""));
  const measured = (name: string, now: number, expected: (report: ReturnType<typeof run>) => void) => {
    const moved = movedBy(() => expected(run(now)));
    assert.ok(moved.read <= READ_LIMIT, `${name} read ${moved.read} bytes, more than ${READ_LIMIT}`);
    assert.ok(moved.written <= WRITE_LIMIT, `${name} wrote ${moved.written} bytes, more than ${WRITE_LIMIT}`);
  };
  newCalls(0);
  measured("a light run", NOW + 60_000, (report) => assert.deepEqual([report.light, report.ghCalls?.added], [true, NEW_EVENTS]));
  newCalls(NEW_EVENTS);
  measured("an hourly run", NOW + 3_600_000, (report) => assert.deepEqual([report.hourly, report.ghCalls?.added], [true, NEW_EVENTS]));
  appendFileSync(storePath, `${JSON.stringify({ id: "turn:follows", kind: "turn", source: "transcript", at: NOW, session: "worker-1", transcript: "session-0", row: 1, pr: null, repo: null })}\n`);
  measured("a run with corrections", NOW + 3_660_000, (report) => assert.equal(report.ghCalls?.rekeyed, NEW_EVENTS));
});

test("HEY-403: POSITIVE CONTROL: reading the store whole and rewriting it to correct one line, as before, is past both limits", { skip }, () => {
  const { storePath } = host();
  const moved = movedBy(() => {
    appendToStore(openStore(storePath), [{ ...stored(1), keyedBy: "session" } as unknown as TraceEvent]);
    rewriteStore(storePath);
  });
  assert.ok(moved.read > READ_LIMIT, `read ${moved.read}`);
  assert.ok(moved.written > WRITE_LIMIT, `wrote ${moved.written}`);
});
