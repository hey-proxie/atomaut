/**
 * #2483: A PER-ROW INSTANCE IS NEVER `/clear`ed (chairman, via `ceo`, 2026-09-25). A spawned `worker-<n>` and a
 * `reviewer-<n>` have one row as their whole life, so a failing check or a refusal on THEIR pull request is the same
 * task and not an unrelated topic; wiping the window discards exactly what the order is about.
 *
 * THERE ARE TWO CLEAR PATHS AND EACH IS DRIVEN HERE: `deliver` (the gate's, and a queued handoff's through
 * `deliverHandoffs`) and `clearThenPrompt` (every `prompt:session`, reached here through its CLI as well as directly).
 * The controls sit in the SAME file: `ceo`, `product-manager`, `orchestrator` and `worker-tooling` are still cleared
 * on both paths, because a predicate that matches everything passes the instance half by clearing nothing.
 *
 * A clear costs five seconds (`CLEAR_SETTLE_MS`), so the control tests hold the file's runtime.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compactContext } from "../../ticket-mode/seat-prompt/context-reset.ts";
import { isPerRowInstance, instanceCacheRead } from "../../ticket-mode/seat-prompt/context-window.ts";
import { COMPACT_THRESHOLD_TOKENS } from "../../ticket-mode/seat-prompt/compact-threshold.ts";
import { clearBeforeOrder } from "../../ticket-mode/seat-prompt/clear-before-order.test.support.ts";
import { clearThenPrompt as settlingClearThenPrompt } from "../../sessions/prompt-session-program.ts";

/** #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};
/** A socket that refuses every call: the herdr that cannot be reached. */
const refusing = () => { throw new Error("no socket"); };
/** A `run` whose herdr is gone: every call throws. */
const goneRun = () => { throw new Error("gone"); };
/**
 * #2688: a fixed, EMPTY transcript root, so a test naming a real org label (`worker-4`, `worker-11`,
 * `reviewer-2456` -- all of which are real, reused role names on a shared host) never picks up an
 * unrelated live session's actual transcript and compacts on that account. A test ABOUT the compact check
 * overrides this with {@link transcriptRootFor}'s own directory.
 */
const NO_TRANSCRIPTS = join(tmpdir(), "a11y-2688-no-transcripts");
const clearThenPrompt: typeof settlingClearThenPrompt = (...arguments_) => {
  const [run, order, options] = arguments_;
  return settlingClearThenPrompt(run, order, { contextRoot: NO_TRANSCRIPTS, ...options, sleep: noSettle });
};

function assertCacheReadFromTranscript(): void {
  const directory = transcriptRootFor("worker-11", 130_321);
  try {
    assert.equal(instanceCacheRead("worker-11", { root: directory }), 130_321);
    assert.equal(instanceCacheRead("worker-4", { root: directory }), null, "a different session's transcript says nothing about this one");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * #2688: a transcript root with ONE file naming `label`, whose last (and only) turn read `cacheRead`
 * tokens -- the shape `claudeTurns` actually reads: the wake preamble's own words for {@link sessionOf} to
 * find, and one usage record for the figure itself. The caller removes the directory.
 */
function transcriptRootFor(label: string, cacheRead: number): string {
  const directory = mkdtempSync(join(tmpdir(), "compact-2688-"));
  const lines = [
    JSON.stringify({ type: "user", message: { role: "user", content: `You are \`${label}\`, an org session in this repository.` } }),
    JSON.stringify({ type: "assistant", message: { id: "m1", model: "claude-opus-5",
      usage: { input_tokens: 5, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 12 } } }),
  ];
  writeFileSync(join(directory, "t.jsonl"), `${lines.join("\n")}\n`);
  return directory;
}
const STANDING = ["ceo", "product-manager", "orchestrator", "worker-tooling"];
const INSTANCES = ["worker-4", "worker-11", "reviewer-2456"];

function assertPromptedWithoutClear(label: string): void {
  const recording = recorder();
  assert.equal(clearThenPrompt(recording.run, { label, text: "the check failed" }, { sender: "worker-5" }), null);
  assert.deepEqual(recording.cleared(), [], `${label} was not cleared`);
  assert.equal(recording.typed().length, 1, `${label}: the text was typed`);
}

function assertClearedFirstWhenPrompted(label: string): void {
  const recording = recorder();
  assert.equal(clearThenPrompt(recording.run, { label, text: "a ruling" }, { sender: "worker-5" }), null);
  assert.deepEqual(recording.cleared(), [label], `${label} was cleared`);
  assert.equal(recording.typed()[0], `${label}: /clear`, `${label}: first`);
}

/** A `run` that records every herdr call. */
function recorder() {
  const calls: string[][] = [];
  return { calls, run: (arguments_: string[]) => { calls.push(arguments_); return "{}"; },
    typed: () => calls.filter((c) => c[2] === "agent" && c[3] === "prompt").map((c) => `${c[4]}: ${c[5]}`),
    cleared: () => calls.filter((c) => c[2] === "agent" && c[3] === "prompt" && c[5] === "/clear").map((c) => c[4]) };
}

test("#2483 the predicate: an instance by either reader is one; every standing seat is not (positive control inside)", () => {
  for (const label of INSTANCES) assert.equal(isPerRowInstance(label), true, `${label} is an instance`);
  for (const label of [...STANDING, "worker-capture", "worker-judge", "reviewer", "reviewer-2"]) {
    assert.equal(isPerRowInstance(label), false, `${label} is a standing seat (or the retired reviewer-2) and is cleared`);
  }
});

test("#2483 clearThenPrompt: an instance gets its text and no /clear", () => {
  for (const label of INSTANCES) assertPromptedWithoutClear(label);
});

test("#2483 clearThenPrompt CONTROL: the standing seats are still cleared first", () => {
  for (const label of STANDING) assertClearedFirstWhenPrompted(label);
});

test("#2483 clearBeforeOrder says whether a clear was sent, and passes a refusal through for a standing seat", () => {
  const recording = recorder();
  assert.deepEqual(clearBeforeOrder(recording.run, "reviewer-2456", { sleep: noSettle, contextRoot: NO_TRANSCRIPTS }), { sent: false, refusal: null });
  assert.deepEqual(recording.calls, [], "an instance is not even asked, below #2688's threshold");
  const got = clearBeforeOrder(refusing, "orchestrator", { sleep: noSettle, contextRoot: NO_TRANSCRIPTS });
  assert.equal(got.sent, true);
  assert.match(String(got.refusal), /orchestrator: \/clear refused/);
});

test("#2688 instanceCacheRead: the live proxy read straight from the instance's own transcript, null when none names it", () => {
  assertCacheReadFromTranscript();
  assert.equal(instanceCacheRead("worker-11", { root: NO_TRANSCRIPTS }), null, "no transcript at all is CANNOT TELL, never zero");
});

function assertNewerTranscriptWins(directory: string): void {
  const older = join(directory, "a.jsonl");
  const newer = join(directory, "b.jsonl");
  writeTranscript(older, 500_000);
  writeTranscript(newer, 1_000);
  const past = new Date(Date.now() - 60_000);
  utimesSync(older, past, past);
  assert.equal(instanceCacheRead("worker-11", { root: directory }), 1_000, "the newer, smaller figure wins over the older, larger one");
}

/** One transcript file naming `worker-11`, reading `cacheRead`, written to `path` directly (no fresh temp directory). */
function writeTranscript(path: string, cacheRead: number): void {
  writeFileSync(path, `${[
    JSON.stringify({ type: "user", message: { role: "user", content: "You are `worker-11`, an org session in this repository." } }),
    JSON.stringify({ message: { id: "m", model: "x", usage: { cache_read_input_tokens: cacheRead } } }),
  ].join("\n")}\n`);
}

test("#2688 instanceCacheRead: the MOST RECENTLY WRITTEN transcript naming this session wins", () => {
  const directory = mkdtempSync(join(tmpdir(), "compact-2688-multi-"));
  try {
    assertNewerTranscriptWins(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("#2688 compactContext: submits /compact, waits, and reports a refusal the same way clearContext does", () => {
  const recording = recorder();
  assert.equal(compactContext(recording.run, "worker-11", noSettle), null);
  assert.deepEqual(recording.typed(), ["worker-11: /compact"]);
  assert.match(String(compactContext(goneRun, "worker-11", noSettle)), /worker-11: \/compact refused \(gone\)/);
});

function assertCompactNotCleared(directory: string): void {
  const recording = recorder();
  assert.deepEqual(clearBeforeOrder(recording.run, "worker-11", { sleep: noSettle, contextRoot: directory }), { sent: false, refusal: null });
  assert.deepEqual(recording.typed(), ["worker-11: /compact"]);
  assert.deepEqual(recording.cleared(), [], "never a /clear -- #2483 stands");
}

test("#2688 clearBeforeOrder: an instance over the threshold is sent /compact, never /clear", () => {
  const directory = transcriptRootFor("worker-11", COMPACT_THRESHOLD_TOKENS + 1);
  try {
    assertCompactNotCleared(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertNothingSentAtThreshold(): void {
  const directory = transcriptRootFor("worker-11", COMPACT_THRESHOLD_TOKENS);
  try {
    assertNothingSentAt(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function assertNothingSentAt(directory: string): void {
  const recording = recorder();
  assert.deepEqual(clearBeforeOrder(recording.run, "worker-11", { sleep: noSettle, contextRoot: directory }), { sent: false, refusal: null });
  assert.deepEqual(recording.calls, [], "AT the threshold is not OVER it");
}

function assertNothingSentWithoutTranscript(): void {
  const recording = recorder();
  assert.deepEqual(clearBeforeOrder(recording.run, "worker-11", { sleep: noSettle, contextRoot: NO_TRANSCRIPTS }), { sent: false, refusal: null });
  assert.deepEqual(recording.calls, [], "cannot tell is never assumed large enough to compact");
}

test("#2688 clearBeforeOrder CONTROL: AT the threshold (not over it), and no transcript at all, sends nothing", () => {
  assertNothingSentAtThreshold();
  assertNothingSentWithoutTranscript();
});

function assertCompactRefusalPassesThrough(directory: string): void {
  const got = clearBeforeOrder(refusing, "worker-11", { sleep: noSettle, contextRoot: directory });
  assert.equal(got.sent, false);
  assert.match(String(got.refusal), /worker-11: \/compact refused/);
}

test("#2688 clearBeforeOrder passes a refused /compact through, and the caller still sends the order (mirrors #2483's clear refusal)", () => {
  const directory = transcriptRootFor("worker-11", COMPACT_THRESHOLD_TOKENS + 1);
  try {
    assertCompactRefusalPassesThrough(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertCompactedNotClearedBeforeText(directory: string): void {
  const recording = recorder();
  assert.equal(clearThenPrompt(recording.run, { label: "reviewer-2456", text: "the check failed" }, { sender: "worker-5", contextRoot: directory }), null);
  assert.deepEqual(recording.cleared(), []);
  assert.equal(recording.typed()[0], "reviewer-2456: /compact");
  assert.equal(recording.typed().length, 2, "the compact, then the text");
}

test("#2688 clearThenPrompt: an over-threshold instance is compacted, not cleared, before its text", () => {
  const directory = transcriptRootFor("reviewer-2456", COMPACT_THRESHOLD_TOKENS + 1);
  try {
    assertCompactedNotClearedBeforeText(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
