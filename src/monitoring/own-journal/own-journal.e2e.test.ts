/** HEY-321: the reader's child and its journalctl, as real processes: what it answers, refuses and kills. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { journalReader } from "./reader.ts";

const SINCE = Date.parse("2026-12-23T00:00:00Z");
const FAILED = "d9b373ed55a64feb8242e02dbe79a49c";
const LINE_SEPARATOR = "\u{2028}";
const PARAGRAPH_SEPARATOR = "\u{2029}";

const record = (fields: Record<string, unknown>): string => JSON.stringify({ _HOSTNAME: "agents", __REALTIME_TIMESTAMP: String(SINCE * 1000), ...fields });

const shared: { read?: ReturnType<typeof readOfOneRun> } = {};

/** One read under a short limit, of a journal with a failed unit and a message that holds both separators: the two cases below look at it. */
const sharedRead = () => (shared.read ??= readOfOneRun());

function readOfOneRun() {
  const separated = record({ UNIT: "a.service", PRIORITY: "3", MESSAGE: `made${LINE_SEPARATOR}up${PARAGRAPH_SEPARATOR}here` });
  return readerOver(String.raw`printf '%s\n' '${printed}' '${separated}'`, 1000).journal.read({ sinceMs: SINCE });
}

/** A reader whose `journalctl` is the shell `script`, first on `PATH`, with the time limit `readMs` when given. */
function readerOver(script: string, readMs?: number) {
  const directory = temporaryDirectory("own-journal-");
  writeFileSync(join(directory, "journalctl"), `#!/bin/sh\ncd "${directory}"\n${script}\n`);
  chmodSync(join(directory, "journalctl"), 0o755);
  return { directory, journal: journalReader({ host: "agents", platform: "linux", readMs, env: { ...process.env, PATH: `${directory}:${process.env.PATH}` } }) };
}

/**
 * Whether the process whose id the file at `path` holds ends within 5 s. A killed process keeps its id until its parent has read its exit, which a busy machine does a moment after the read is refused.
 * @param path the file that holds the process's id
 */
async function hasEnded(path: string): Promise<boolean> {
  const until = Date.now() + 5000;
  while (isRunning(path) && Date.now() < until) await new Promise((done) => setTimeout(done, 20));
  return !isRunning(path);
}

/** Whether the process whose id the file at `path` holds still runs. */
function isRunning(path: string): boolean {
  try {
    process.kill(Number(readFileSync(path, "utf8")), 0);
    return true;
  } catch {
    return false;
  }
}

const printed = record({ UNIT: "a.service", MESSAGE_ID: FAILED, MESSAGE: "it failed" });

test("the real child reads its journalctl since the asked time and answers", async () => {
  const { directory, journal } = readerOver(`echo "$@" > args\necho '${printed}'`);
  const read = await journal.read({ sinceMs: SINCE, unit: "a.service" });
  assert.deepEqual([read.ownHost, read.failedUnits[0]?.failed, read.errors[0]?.total, read.partial], ["agents", 1, 1, undefined]);
  assert.match(readFileSync(join(directory, "args"), "utf8"), new RegExp(`^--since=@${SINCE / 1000} --output=json --all --no-pager --output-fields=MESSAGE,MESSAGE_ID,PRIORITY,`));
});

test("a journalctl that could not read it all is answered as partial, and one with no journal is refused", async () => {
  const partial = readerOver("echo 'Hint: You are currently not seeing messages from other users and the system.' >&2");
  const read = await partial.journal.read({ sinceMs: SINCE });
  assert.equal(read.partial, true);
  const none = readerOver("echo 'No journal files were found.' >&2");
  await assert.rejects(none.journal.read({ sinceMs: SINCE }), /No journal files were found/);
});

test("a journalctl that fails is refused with its first line", async () => {
  const { journal } = readerOver(`echo '${printed}'\necho 'Failed to open journal: no' >&2\necho second >&2\nexit 1`);
  await assert.rejects(journal.read({ sinceMs: SINCE }), { message: "journalctl ended with 1: Failed to open journal: no" });
});

test("a read past its limit is killed with its journalctl, and only two run at once", async () => {
  const { directory, journal } = readerOver("echo $$ >> pids\nexec sleep 60", 2000);
  const late = { status: 502, message: "this host's journal was not read in 2 s: ask for a shorter time (--since)" };
  const first = [journal.read({ sinceMs: SINCE }), journal.read({ sinceMs: SINCE })].map((read) => assert.rejects(read, late));
  await assert.rejects(journal.read({ sinceMs: SINCE }), { status: 503 });
  await Promise.all(first);
  const pids = join(directory, "pids");
  assert.ok(existsSync(pids), "journalctl had started");
  for (const [index, pid] of readFileSync(pids, "utf8").trim().split("\n").entries()) {
    writeFileSync(`${pids}.${index}`, pid);
    assert.ok(await hasEnded(`${pids}.${index}`), `${pid} still runs 5 s after its read was given up`);
  }
  await assert.rejects(journal.read({ sinceMs: SINCE }), { status: 502 }, "a finished read frees its place");
});

test("a finished read leaves nothing that acts at its time limit", async () => {
  const read = await sharedRead();
  await new Promise((done) => setTimeout(done, 1200));
  assert.equal(read.failedUnits.length, 1, "and the process is still here");
});

test("a message with a line or paragraph separator is one line", async () => {
  const read = await sharedRead();
  assert.equal(read.errors[0]?.total, 1);
  assert.deepEqual(read.errors.map((row) => row.total), [1, 1], "the failed unit's line and the separated message, each whole");
});

test("a host with no journalctl on PATH is told which program could not be run", async () => {
  const journal = journalReader({ host: "agents", platform: "linux", env: { PATH: temporaryDirectory("own-journal-empty-") } });
  await assert.rejects(journal.read({ sinceMs: SINCE }), { message: "spawn journalctl ENOENT" });
});

test("the host's own name, when asked for, leaves out lines another name wrote", async () => {
  const lines = ["agents", "old-name"].map((host) => record({ _HOSTNAME: host, UNIT: "a.service", MESSAGE_ID: FAILED, MESSAGE: "it failed" }));
  const { journal } = readerOver(lines.map((line) => `echo '${line}'`).join("\n"));
  const named = await journal.read({ sinceMs: SINCE, host: "agents" });
  assert.deepEqual([named.failedUnits.map((row) => row.host), named.errors.map((row) => row.host)], [["agents"], ["agents"]]);
  const all = await journal.read({ sinceMs: SINCE });
  assert.equal(all.failedUnits.length, 2);
});

test("a child that could not be started at all, with no streams, is refused with its error", async () => {
  const journal = journalReader({ host: "agents", platform: "linux", env: { ...process.env, PAST_THE_LENGTH_LIMIT: "x".repeat(200_000) } });
  await assert.rejects(journal.read({ sinceMs: SINCE }), /E2BIG/);
});
