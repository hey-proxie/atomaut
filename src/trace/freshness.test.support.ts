/**
 * Split out of `src/trace/freshness.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: CliHome, FIRST_WINDOW, GH_BIN, GH_CALLS, HOST_FILE, INGEST_TOOK, MINUTE, NOW, PROJECT, SCRATCH, TRACE, TWO_DAYS, assertCountedAsFailed, attachment, blockRecord, bookkeeping, cliHome, home, message, oldTurns, other, putOffRig, readingAfter, recorder, runUnit, setMtime, turn, wakeRecord, writeStore.
 */
// @ts-check

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { ingestThenCheck, sessionsWorking, storeFreshness, transcriptRoots } from "./freshness.ts";
import type { Effects } from "./freshness.ts";
import { freshnessRun } from "./freshness-run.ts";

export const MINUTE = 60 * 1000;

export const NOW = Date.parse("2026-10-10T12:00:00Z");

export /** A `turn` line; `transcript` is the key the store's turn carries for a Claude transcript (the file's name without `.jsonl`). */
const turn = (id: string, at: number, transcript?: string) => JSON.stringify({ id, kind: "turn", at, ...(transcript === undefined ? {} : { transcript }) });

export const other = (id: string, at: number) => JSON.stringify({ id, kind: "gh_call", at });

export const writeStore = (path: string, lines: string[]) => writeFileSync(path, `${lines.join("\n")}\n`);

export /** A transcript line. An `assistant` line carries `message.usage`, as Claude Code writes it, so the store builds a turn from it; a `user` line (a prompt or a tool's result) makes none. */
const message = (type: "assistant" | "user", at: number) => JSON.stringify({ type, timestamp: new Date(at).toISOString(), uuid: `u${at}`, message: { role: type, content: "x", ...(type === "assistant" ? { usage: { input_tokens: 1, output_tokens: 1 } } : {}) } });

export const attachment = (at: number) => JSON.stringify({ type: "attachment", timestamp: new Date(at).toISOString(), attachment: { type: "total_tokens_reminder" } });

export const bookkeeping = () => [JSON.stringify({ type: "last-prompt", lastPrompt: "x", sessionId: "s" }), JSON.stringify({ type: "cost-state", sessionId: "s", totalCostUSD: 1 })];

export const setMtime = (path: string, at: number) => utimesSync(path, new Date(at), new Date(at));

export /** The store's reading in a fresh home whose one turn is `storeAge` old and whose transcript was last written `touchAge` ago. */
function readingAfter(storeAge: number, touchAge: number) {
  const fakeHome = home();
  writeStore(fakeHome.storePath, [turn("t1", NOW - storeAge)]);
  fakeHome.touch(touchAge);
  return fakeHome.read();
}

export /** A scratch home with one transcript (`session.jsonl`, so its turns are keyed `session`), and a store beside the cache directory the tool names. */
function home() {
  const dir = tmpDir("freshness-");
  const claude = join(dir, ".claude", "projects", "-proj");
  mkdirSync(claude, { recursive: true });
  const transcript = join(claude, "session.jsonl");
  const storePath = join(dir, "store", "events.ndjson");
  mkdirSync(join(dir, "store"), { recursive: true });
  const touch = (ageMs: number, now = NOW) => { writeFileSync(transcript, `${[message("user", now - ageMs - 1000), message("assistant", now - ageMs)].join("\n")}\n`); setMtime(transcript, now - ageMs); };
  const working = (now = NOW) => sessionsWorking({ roots: transcriptRoots(dir), now });
  const read = (now = NOW) => storeFreshness({ storePath, now, roots: transcriptRoots(dir) });
  return { dir, claude, transcript, storePath, touch, working, read };
}

export const TWO_DAYS = 2 * 24 * 60 * MINUTE;

export const FIRST_WINDOW = 1024 * 1024;

export const oldTurns = (count: number, prefix = "old") => Array.from({ length: count }, (_, i) => turn(`${prefix}${i}`, NOW - TWO_DAYS + i)); // ~45 bytes a line

export /** One run of the unit with a clock that the ingest moves: `INGEST_TOOK` passes between the clock's one reading and the check, as a real ingest's seconds do. The ingest is a stand-in: the hold-back itself is `store.ts`'s and is tested there. */
const INGEST_TOOK = 20 * 1000;

export async function runUnit(fakeHome: ReturnType<typeof home>, messageAgeAtIngestStart: number) {
  let clock = NOW;
  let reads = 0;
  writeStore(fakeHome.storePath, [turn("t1", NOW - 11 * MINUTE)]); // the newest turn is old: only the message below can make this stale
  writeFileSync(fakeHome.transcript, `${message("assistant", NOW - messageAgeAtIngestStart)}\n`);
  setMtime(fakeHome.transcript, NOW - messageAgeAtIngestStart);
  const { sent, effects } = recorder();
  const ran = await ingestThenCheck({
    storePath: fakeHome.storePath, roots: transcriptRoots(fakeHome.dir), effects,
    clock: () => { reads += 1; return clock; },
    ingest: () => { clock += INGEST_TOOK; return "ingested"; },
  });
  return { ...ran, sent, reads, checkedAt: clock };
}

export /** The effects as a recorder, each of which can be made to refuse. */
function recorder(refuse: { comment?: boolean; order?: boolean } = {}) {
  const sent: { comment: string[]; order: string[]; log: string[] } = { comment: [], order: [], log: [] };
  const effects: Effects = {
    comment: (body) => { if (refuse.comment) throw new Error("gh: HTTP 502"); sent.comment.push(body); },
    order: (text) => { if (refuse.order) throw new Error("prompt:session refused"); sent.order.push(text); },
    log: (line) => sent.log.push(line),
  };
  return { sent, effects, refuse };
}

export // ---- the CLI: `trace -- --ingest` and `trace -- --freshness`, run as the unit runs them, against a scratch HOME and a fixture host declaration.
const TRACE = fileURLToPath(new URL("./trace.ts", import.meta.url));

export const SCRATCH = mkdtempSync(join(tmpdir(), "freshness-cli-"));

export const PROJECT = join(SCRATCH, "project");

export const HOST_FILE = join(SCRATCH, "host.json");

export /** A `gh` that records that it was called and fails: a mode that "calls no GitHub" leaves the record absent. */
const GH_BIN = join(SCRATCH, "fake-bin");

export const GH_CALLS = join(SCRATCH, "gh-calls.log");

export const wakeRecord = (timestamp: string, session: string) => JSON.stringify({ type: "user", timestamp, message: { role: "user", content: `\n\n<pasted_content id="1">\nYou are \`${session}\` -- row 9001 has been claimed for you.\n</pasted_content>` } });

export const blockRecord = (timestamp: string, id: string) => JSON.stringify({ type: "assistant", timestamp, requestId: `req_${id}`, message: { id, model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "text", text: "x" }],
  usage: { input_tokens: 2, output_tokens: 50, cache_read_input_tokens: 6448, cache_creation_input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 100 } } } });

export type CliHome = ReturnType<typeof cliHome>;

export /** A scratch HOME for the CLI: a wake ledger, one transcript of one turn, and the places a run would write. */
function cliHome() {
  const dir = mkdtempSync(join(SCRATCH, "home-"));
  mkdirSync(join(dir, ".cache", "atomaut"), { recursive: true });
  writeFileSync(join(dir, ".cache", "atomaut", "wake-ledger"), "");
  mkdirSync(join(dir, ".claude", "projects", "-proj"), { recursive: true });
  const transcript = join(dir, ".claude", "projects", "-proj", "worker.jsonl");
  writeFileSync(transcript, `${[wakeRecord("2026-10-04T10:00:00.000Z", "worker-9001"), blockRecord("2026-10-04T10:00:04.000Z", "msg_w")].join("\n")}\n`);
  const storePath = join(dir, "events.ndjson");
  const run = (...flags: string[]) => spawnSync(process.execPath, [TRACE, "--", ...flags, "--store", storePath], {
    encoding: "utf8", cwd: PROJECT, env: { PATH: `${GH_BIN}:/usr/bin:/bin`, HOME: dir, ATOMAUT_HOST: HOST_FILE },
  });
  return { dir, transcript, storePath, run };
}

export function assertCountedAsFailed({ source, path }: { source: string; path: (dir: string) => string }, fakeHome: CliHome, since: string[]) {
  mkdirSync(path(fakeHome.dir), { recursive: true });
  const ran = fakeHome.run("--ingest", ...since);
  assert.match(ran.stdout, /^ingest: 1 transcripts read, 0 unchanged, \d+ events added, 1 failed/, `${source}: the failure is counted\n${ran.stdout}${ran.stderr}`);
  assert.match(ran.stdout, new RegExp(`^ {2}failed: ${path(fakeHome.dir).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "m"), `${source}: and named`);
  assert.equal(ran.status, 1, `${source}: and the exit code says so, so a unit over it shows FAILED`);
}

export /** A run of the unit over a stale store, with its lease and ingest stubbed, at `at`. */
function putOffRig() {
  const fakeHome = home();
  writeStore(fakeHome.storePath, [turn("t1", NOW - 40 * MINUTE)]);
  const { sent, effects } = recorder();
  const events: string[] = [];
  const at = async (now: number, lease: "given" | "put off", signal: NodeJS.Signals | null = null) => {
    fakeHome.touch(11 * MINUTE, now);
    return freshnessRun({
      storePath: fakeHome.storePath, roots: transcriptRoots(fakeHome.dir), effects, clock: () => now,
      lease: async () => (lease === "put off" ? { putOff: "waits for memory: the host is full" } : { close: () => void events.push("close"), killed: (job) => void events.push(`killed ${job}`) }),
      ingest: () => { events.push("ingest"); return { status: signal === null ? 0 : null, signal }; },
    });
  };
  return { fakeHome, sent, events, at };
}
