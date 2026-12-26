// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearContext -- every herdr call is the injected `run`; the clock, the transcripts, the roster and the state directory are injected, so nothing here reaches gh
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, chmodSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareContext } from "../../wake/fyi-queue.ts";
import { stateFileVerdict, CONTEXT_ACTION, KEEP_WITHIN_MS, KEEP_FILL_TOKENS, STATE_FILE_MAX_BYTES } from "../../wake/fyi-delivery-and-limits.ts";
import { orderClockIn } from "../../wake/merge-queue-wait.ts";
import { testEach } from "../../lib/test-each.ts";
import type { DecideOptions } from "./wake-clear-instead-of-compact.types.ts";

const MINUTE = 60_000;
const NOW = 20 * 60 * 60 * 1000;
const LEAD = "ceo";
const scratch = mkdtempSync(join(tmpdir(), "wake-clear-instead-4072-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const counter = { next: 0 };
const fresh = (prefix: any) => { const directory = join(scratch, `${prefix}-${counter.next++}`); mkdirSync(directory, { recursive: true }); return directory; };

function assertKeptUnderLine(stateBytes: number | null) {
  const got = decide({ agoMs: 10 * MINUTE, tokens: KEEP_FILL_TOKENS, stateBytes });
  assert.equal(got.action, CONTEXT_ACTION.KEPT, `state ${stateBytes}`);
  assert.deepEqual(got.commands, []);
}

function assertClearedOldOrder(stateBytes: number | null) {
  const got = decide({ agoMs: KEEP_WITHIN_MS + 1, tokens: OVER, stateBytes });
  assert.equal(got.action, CONTEXT_ACTION.CLEARED, `state ${stateBytes}`);
  assert.deepEqual(got.commands, ["/clear"]);
}

/**
 * `prepareContext` against a recording herdr; `commands` is what was typed to the window before the order.
 * @param given the order's age, the lead's cache-read tokens and its state file size
 * @param given.agoMs how long before now the previous order landed, in ms
 * @param given.tokens the cache-read tokens of the lead's newest turn
 * @param given.stateBytes the size of the lead's state file, or null for no file
 */
function decide({ agoMs, tokens, stateBytes }: DecideOptions) {
  const calls: any[] = [];
  const run = (arguments_: any) => { calls.push(arguments_); return "{}"; };
  const result = prepareContext(run, LEAD, { sleep: () => {}, contextRoot: transcriptRoot(tokens), sessions: ROSTER,
    clock: clockWith(agoMs, stateDirectoryWith(stateBytes)) });
  const commands = calls.filter((c) => c[3] === "prompt").map((c) => String(c[5]));
  return { ...result, commands };
}

/**
 * The real clock factory, at {@link NOW}, whose record says the previous order landed `agoMs` earlier.
 * @param agoMs how long before now the previous order landed, in ms
 * @param stateDirectory the directory holding the lead's state file
 */
function clockWith(agoMs: any, stateDirectory: any) {
  const base = orderClockIn(fresh("clock"), () => NOW, stateDirectory);
  return { ...base, lastOrderAt: () => NOW - agoMs };
}

/**
 * A state directory holding `bytes` bytes for `LEAD`, or no file at all when `bytes` is null.
 * @param bytes the size of the lead's state file, or null for no file
 */
function stateDirectoryWith(bytes: any) {
  const directory = fresh("state");
  if (bytes !== null) writeFileSync(join(directory, `${LEAD}.md`), "x".repeat(bytes));
  return directory;
}

/**
 * A transcript root whose newest turn for `LEAD` read `cacheRead` tokens (the shape `instanceCacheRead` reads).
 * @param cacheRead the cache-read tokens of the lead's newest turn
 */
function transcriptRoot(cacheRead: any) {
  const directory = fresh("t");
  writeFileSync(join(directory, "t.jsonl"), `${[
    JSON.stringify({ type: "user", message: { role: "user", content: `You are \`${LEAD}\`, an org session in this repository.` } }),
    JSON.stringify({ type: "assistant", message: { id: "m1", model: "claude-opus-5",
      usage: { input_tokens: 5, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 12 } } }),
  ].join("\n")}\n`);
  return directory;
}

const OVER = KEEP_FILL_TOKENS + 1;
/** A roster in which `ceo` is a standing seat that is NOT persistent, so the recent-order decision is the one that runs. */
const ROSTER = join(scratch, "sessions.json");
writeFileSync(ROSTER, JSON.stringify({ live: [{ name: LEAD, role: "ceo" }] }));

const RECENT_OVER_LINE = [
  { name: "state file present and under its cap: CLEARED, not compacted", stateBytes: 1_000, action: CONTEXT_ACTION.CLEARED, commands: ["/clear"] },
  { name: "NO state file: COMPACTED as before (the safe fallback), and silently, since absent is the ordinary state", stateBytes: null, action: CONTEXT_ACTION.COMPACTED, commands: ["/compact"] },
];

testEach("recent, over the line: CLEARED with a state file under its cap, COMPACTED without one", RECENT_OVER_LINE, (scenario) => {
  const got = decide({ agoMs: 10 * MINUTE, tokens: OVER, stateBytes: scenario.stateBytes });
  assert.equal(got.action, scenario.action);
  assert.deepEqual(got.commands, scenario.commands);
  assert.equal(got.stateRefusal, undefined);
});

test("recent, under the line: still KEPT, with or without a state file", () => {
  for (const stateBytes of [null, 1_000]) {
    assertKeptUnderLine(stateBytes);
  }
});

test("an old order: still CLEARED, with or without a state file; the state file changes nothing here", () => {
  for (const stateBytes of [null, 1_000]) {
    assertClearedOldOrder(stateBytes);
  }
});

test("the size cap: a file AT the cap is used, one byte over is refused with its size and the window is compacted", () => {
  const at = decide({ agoMs: 10 * MINUTE, tokens: OVER, stateBytes: STATE_FILE_MAX_BYTES });
  assert.equal(at.action, CONTEXT_ACTION.CLEARED);

  const over = decide({ agoMs: 10 * MINUTE, tokens: OVER, stateBytes: STATE_FILE_MAX_BYTES + 1 });
  assert.equal(over.action, CONTEXT_ACTION.COMPACTED);
  assert.deepEqual(over.commands, ["/compact"]);
  assert.match((over.stateRefusal as any), new RegExp(`is ${STATE_FILE_MAX_BYTES + 1} bytes, over the ${STATE_FILE_MAX_BYTES}-byte cap`));
  assert.match((over.stateRefusal as any), /not truncated/);
});

test("an oversized file is not truncated: its bytes on disk are the same after the verdict", () => {
  const directory = stateDirectoryWith(STATE_FILE_MAX_BYTES + 5);
  const file = join(directory, `${LEAD}.md`);
  const before = readFileSync(file);
  const verdict = stateFileVerdict(LEAD, orderClockIn(fresh("clock"), () => NOW, directory));
  assert.equal(verdict.usable, false);
  assert.deepEqual(readFileSync(file), before);
});

test("an EMPTY state file is not a state to rehydrate from: compacted, and it says why", () => {
  const got = decide({ agoMs: 10 * MINUTE, tokens: OVER, stateBytes: 0 });
  assert.equal(got.action, CONTEXT_ACTION.COMPACTED);
  assert.match((got.stateRefusal as any), /is empty/);
});

test("a clock that names no state directory (a caller with no record) compacts, and its file in another directory is not read", () => {
  const stray = stateDirectoryWith(1_000);
  assert.ok(stray);
  const calls = [];
  const clock = { now: () => NOW, lastOrderAt: () => NOW - 10 * MINUTE, recordOrder: () => {} };
  const got = prepareContext((arguments_) => { calls.push(arguments_); return "{}"; }, LEAD,
    { sleep: () => {}, contextRoot: transcriptRoot(OVER), sessions: ROSTER, clock });
  assert.equal(got.action, CONTEXT_ACTION.COMPACTED);
});

test("the default state directory is `state/` beside the record directory, one file per label", () => {
  const ledgerDirectory = fresh("ledger");
  const clock = orderClockIn(join(ledgerDirectory, "last-order"));
  assert.equal(clock.stateFile!(LEAD), join(ledgerDirectory, "state", `${LEAD}.md`));
});

test("a DIRECTORY at the state file's path is not a state: compacted, and it says it is not a regular file", () => {
  const directory = fresh("state");
  mkdirSync(join(directory, `${LEAD}.md`));
  const clock = clockWith(10 * MINUTE, directory);
  const calls: any[] = [];
  const got = prepareContext((arguments_) => { calls.push(arguments_); return "{}"; }, LEAD,
    { sleep: () => {}, contextRoot: transcriptRoot(OVER), sessions: ROSTER, clock });
  assert.equal(got.action, CONTEXT_ACTION.COMPACTED);
  assert.deepEqual(calls.filter((c) => c[3] === "prompt").map((c) => String(c[5])), ["/compact"]);
  assert.match((got.stateRefusal as any), /is not a regular file/);
});

test("a file that cannot be opened is not a state either (skipped when the process can read anything, as root)", { skip: process.getuid?.() === 0 ? "running as root: mode 000 does not stop the read" : false }, () => {
  const directory = stateDirectoryWith(1_000);
  chmodSync(join(directory, `${LEAD}.md`), 0o000);
  const verdict = stateFileVerdict(LEAD, orderClockIn(fresh("clock"), () => NOW, directory));
  assert.equal(verdict.usable, false);
  assert.match((verdict.refusal as any), /could not be read/);
});
