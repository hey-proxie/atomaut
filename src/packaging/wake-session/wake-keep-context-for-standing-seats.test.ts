// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearContext -- every herdr call is the injected `run`; the clock, the transcripts and the roster are injected too, so nothing here reaches gh
/**
 * A standing lead's context is kept when its previous order was at most 30 minutes ago (KEEP_WITHIN_MS) and its window is at most the fill threshold (KEEP_FILL_TOKENS, 50% of 200k); it is compacted when the order was recent and the window is over the threshold; otherwise, and whenever either fact cannot be read, it is cleared.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { OutputCall, RestoreOutput, Scenario } from "./wake-keep-context-for-standing-seats.types.ts";
import { deliver, prepareContext } from "../../wake/fyi-queue.ts";
import { deliverHandoffs } from "../../wake/session-endings.ts";
import { clearBeforeOrder, orderClockIn } from "../../wake/merge-queue-wait.ts";
import { keepsContext, CONTEXT_ACTION, KEEP_WITHIN_MS, KEEP_FILL_TOKENS, COMPACT_THRESHOLD_TOKENS } from "../../wake/fyi-delivery-and-limits.ts";
import { clearThenPrompt, promptWithContext, promptOrQueue, queueOrLose } from "../../sessions/prompt-session-program.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";

const noSettle = () => {};
const MINUTE = 60_000;
const NOW = 20 * 60 * 60 * 1000;
const scratch = temporaryDirectoryForFile("keep-3440-");

/** A transcript root holding no transcript at all: "cannot tell". */
const NO_TRANSCRIPTS = join(scratch, "no-transcripts");

const LEAD = "ceo";
const ROSTER = ["ceo", "product-manager", "orchestrator", "worker-capture", "worker-judge", "worker-tooling"];
const agents = (labels: string[]) => labels.map((label) => ({ label, status: "idle" }));
const order = () => ({ session: LEAD, cause: "changes-requested", causeKey: `${LEAD}/changes-requested/pr-3440/k`,
  prompt: "Your PR has a refusal to answer." });
/** The first-contact order: typed into a cleared window, never into a kept or compacted one. */
const FIRST_CONTACT = /an org session in this repository/;
/** The follow-up order: typed into a kept or compacted window, never into a cleared one. */
const FOLLOW_UP = /\[(?:order:\S+ )?session:[a-z0-9-]+ cause:\S+\]/;

const SCENARIOS: Scenario[] = [
  { name: "(1) 10 minutes ago, small window", ago: 10 * MINUTE, tokens: 80_000, action: CONTEXT_ACTION.KEPT },
  { name: "(2) 31 minutes ago, small window", ago: 31 * MINUTE, tokens: 80_000, action: CONTEXT_ACTION.CLEARED },
  { name: "(3) 10 minutes ago, over the fill threshold", ago: 10 * MINUTE, tokens: KEEP_FILL_TOKENS + 1, action: CONTEXT_ACTION.COMPACTED },
  { name: "(4a) no previous order on record", ago: null, tokens: 80_000, action: CONTEXT_ACTION.CLEARED },
  { name: "(4b) a recent order and an unreadable transcript", ago: 10 * MINUTE, tokens: null, action: CONTEXT_ACTION.CLEARED },
  { name: "N's boundary: exactly N ago is kept", ago: KEEP_WITHIN_MS, tokens: 80_000, action: CONTEXT_ACTION.KEPT },
  { name: "N's boundary: one millisecond past N is cleared", ago: KEEP_WITHIN_MS + 1, tokens: 80_000, action: CONTEXT_ACTION.CLEARED },
  { name: "fill boundary: exactly the threshold is kept", ago: 10 * MINUTE, tokens: KEEP_FILL_TOKENS, action: CONTEXT_ACTION.KEPT },
  { name: "fill boundary: one token past it is compacted", ago: 10 * MINUTE, tokens: KEEP_FILL_TOKENS + 1, action: CONTEXT_ACTION.COMPACTED },
  { name: "a record from the future cannot be an age", ago: -MINUTE, tokens: 80_000, action: CONTEXT_ACTION.CLEARED },
];
const rootFor = (s: Scenario) => (s.tokens === null ? NO_TRANSCRIPTS : transcriptRootFor(LEAD, s.tokens));

/**
 * A transcript root whose newest turn for `label` read `cacheRead` tokens (the shape `instanceCacheRead` reads).
 * @param label the session whose transcript this is
 * @param cacheRead the cache-read tokens of that turn
 */
function transcriptRootFor(label: string, cacheRead: number): string {
  const directory = temporaryDirectory("t-", scratch);
  writeFileSync(join(directory, "t.jsonl"), `${[
    JSON.stringify({ type: "user", message: { role: "user", content: `You are \`${label}\`, an org session in this repository.` } }),
    JSON.stringify({ type: "assistant", message: { id: "m1", model: "claude-opus-5",
      usage: { input_tokens: 5, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 12 } } }),
  ].join("\n")}\n`);
  return directory;
}
/** The commands a window was sent before the order, as the scenario's expected outcome says they should be. */
const COMMANDS: Record<string, string[]> = {
  [CONTEXT_ACTION.KEPT]: [], [CONTEXT_ACTION.COMPACTED]: ["/compact"], [CONTEXT_ACTION.CLEARED]: ["/clear"] };

function viaDeliver(scenario: Scenario) {
  const recording = recorder();
  const clock = clockWith(scenario.ago);
  const got = deliver([order()], { agents: agents([LEAD]), roster: ROSTER }, { run: recording.run, sleep: noSettle, contextRoot: rootFor(scenario), clock });
  return { recording, clock, got, typedOrder: recording.typed().at(-1) ?? "" };
}

/**
 * A clock at {@link NOW} whose record says the lead's previous order landed `agoMs` earlier (`null`: none on record).
 * @param agoMs how long before {@link NOW} that order landed, or `null` for none
 */
function clockWith(agoMs: number | null) {
  const recorded: string[] = [];
  return { recorded,
    now: () => NOW,
    lastOrderAt: (who: string) => (who === LEAD && agoMs !== null ? NOW - agoMs : null),
    recordOrder: (who: string) => { recorded.push(who); } };
}

/**
 * A `run` recording every herdr call; `typed()` is what each session was sent, in order.
 * @param refuse the texts whose prompt is refused, when the prompt contains one of them
 */
function recorder(refuse: string[] = []) {
  const calls: string[][] = [];
  return { calls,
    run: (arguments_: string[]) => {
      calls.push(arguments_);
      if (arguments_[3] === "prompt" && refuse.some((r) => String(arguments_[5]).includes(r))) throw new Error(`refused ${arguments_[5]}`);
      return "{}";
    },
    typed: () => calls.filter((c) => c[2] === "agent" && c[3] === "prompt").map((c) => `${c[4]}: ${c[5]}`),
    commands: () => calls.filter((c) => c[2] === "agent" && c[3] === "prompt" && String(c[5]).startsWith("/")).map((c) => String(c[5])) };
}
function viaClearThenPrompt(scenario: Scenario) {
  const recording = recorder();
  const clock = clockWith(scenario.ago);
  const report = clearThenPrompt(recording.run, { label: LEAD, text: "Your PR has a refusal to answer." }, { sleep: noSettle, contextRoot: rootFor(scenario), clock });
  return { recording, clock, report, typedOrder: recording.typed().at(-1) ?? "" };
}

for (const scenario of SCENARIOS) {
  test(`#3440 deliver ${scenario.name}: ${scenario.action}, and the order is typed in the matching shape`, () => {
    const { recording, clock, got, typedOrder } = viaDeliver(scenario);
    assert.deepEqual(got.refused, []);
    assert.deepEqual(recording.commands(), COMMANDS[scenario.action], `the window commands sent before the order: ${JSON.stringify(recording.typed())}`);
    assert.equal(recording.typed().length, COMMANDS[scenario.action].length + 1, "and the order WAS typed, so a short list is not an empty run");
    assert.match(typedOrder, scenario.action === CONTEXT_ACTION.CLEARED ? FIRST_CONTACT : FOLLOW_UP);
    assert.doesNotMatch(typedOrder, scenario.action === CONTEXT_ACTION.CLEARED ? FOLLOW_UP : FIRST_CONTACT);
    assert.deepEqual(clock.recorded, [LEAD], "the order's time is recorded once it landed");
  });

  test(`#3440 (5) clearThenPrompt takes the same decision as deliver: ${scenario.name}`, () => {
    const delivered = viaDeliver(scenario);
    const clearThenPrompted = viaClearThenPrompt(scenario);
    assert.equal(clearThenPrompted.report, null);
    assert.deepEqual(clearThenPrompted.recording.commands(), delivered.recording.commands(), "the same commands before the order, from either caller");
    assert.equal(clearThenPrompted.recording.typed().length, delivered.recording.typed().length);
    assert.equal(FOLLOW_UP.test(clearThenPrompted.typedOrder), FOLLOW_UP.test(delivered.typedOrder), "and the same shape");
    assert.equal(promptWithContext(recorder().run, { label: LEAD, text: "x" }, { sleep: noSettle, contextRoot: rootFor(scenario), clock: clockWith(scenario.ago) }).action,
      scenario.action, "and prepareContext's own word for it");
  });
}

test("#3440 a kept lead's follow-up says its earlier readings are stale; a cleared one's first-contact order is not given the clause", () => {
  const kept = viaDeliver(SCENARIOS[0]).typedOrder;
  const cleared = viaDeliver(SCENARIOS[1]).typedOrder;
  assert.match(kept, /re-read the row, the PR and the API before acting/);
  assert.doesNotMatch(cleared, /Your window was NOT cleared/);
});

test("#3440 (3) a refused /compact is reported and the order still goes (mirrors #2483 and #2688)", () => {
  const scenario = SCENARIOS[2];
  const recording = recorder(["/compact"]);
  const got = deliver([order()], { agents: agents([LEAD]), roster: ROSTER }, { run: recording.run, sleep: noSettle, contextRoot: rootFor(scenario), clock: clockWith(scenario.ago) });
  assert.deepEqual(got.refused, [], "one order, one status: delivered, so not also UNDELIVERED (#3546)");
  assert.equal(got.sent.length, 1, `reported on the delivered line: ${JSON.stringify(got)}`);
  assert.match(got.sent[0], /\[.*\/compact refused/);
  assert.equal(recording.typed().at(-1)?.startsWith(`${LEAD}: [order:wake:${LEAD}:`), true, "and the order was typed after the refused /compact");
  const recordingForClear = recorder(["/compact"]);
  const report = clearThenPrompt(recordingForClear.run, { label: LEAD, text: "x" }, { sleep: noSettle, contextRoot: rootFor(scenario), clock: clockWith(scenario.ago) });
  assert.match(String(report), /compact/);
  assert.equal(recordingForClear.typed().length, 2, "clearThenPrompt too: /compact was attempted and the order went");
});

test("#3440 a prompt that was refused records no time: the next order cannot be kept on an order that never landed", () => {
  const recording = recorder(["Your PR has a refusal to answer."]);
  const clock = clockWith(10 * MINUTE);
  const report = clearThenPrompt(recording.run, { label: LEAD, text: "Your PR has a refusal to answer." }, { sleep: noSettle, contextRoot: transcriptRootFor(LEAD, 1), clock });
  assert.match(String(report), /^prompt refused/);
  assert.deepEqual(clock.recorded, []);
});

function assertBatchedHeaderLine(scenario: Scenario): void {
  const text = batchedHeaderOf(scenario);
  assert.doesNotMatch(text, /each delivery clears your context/, `${scenario.name}: the sentence that was true only of a clear`);
  assert.match(text, /2 ORDERS WERE QUEUED FOR YOU/, `${scenario.name}: it is the batched header, so the absence above is not an absent header`);
  assert.doesNotMatch(text, /@@CONTEXT@@/, `${scenario.name}: the placeholder was filled`);
}

/**
 * The last line typed into the window of a batch of two handoffs to LEAD, for a scenario.
 * @param scenario the scenario whose window is read
 */
function batchedHeaderOf(scenario: Scenario): string {
  const handoff = [{ id: `handoff/${LEAD}/0001`, session: LEAD, prompt: "the check failed", queuedAt: NOW - 60_000 },
    { id: `handoff/${LEAD}/0002`, session: LEAD, prompt: "and another", queuedAt: NOW - 30_000 }];
  const recording = recorder();
  deliverHandoffs(handoff, { agents: agents([LEAD]), roster: ROSTER }, { run: recording.run, now: NOW, sleep: noSettle, contextRoot: rootFor(scenario), clock: clockWith(scenario.ago) });
  return recording.typed().at(-1) ?? "";
}

test("#3440 (7) the batched-wake header states what THIS delivery did, and the sentence true only of a clear is gone", () => {
  assert.match(batchedHeaderOf(SCENARIOS[0]), /THIS DELIVERY KEPT YOUR CONTEXT/);
  assert.match(batchedHeaderOf(SCENARIOS[2]), /THIS DELIVERY COMPACTED YOUR CONTEXT/);
  assert.match(batchedHeaderOf(SCENARIOS[1]), /THIS DELIVERY CLEARED YOUR CONTEXT/);
  for (const scenario of SCENARIOS) assertBatchedHeaderLine(scenario);
});

/**
 * What `prompt:session` prints to stdout for one scenario.
 * @param scenario the scenario whose window is read
 */
function say(scenario: Scenario): string {
  const directory = temporaryDirectory("ps-", scratch);
  return captured(() => promptOrQueue({ run: recorder().run, label: LEAD, text: "x", agents: agents([LEAD]), path: join(directory, "queue"),
    stance: "decision" as never, sender: "worker-1", sleep: noSettle, contextRoot: rootFor(scenario), clock: clockWith(scenario.ago) })).out;
}

/**
 * What `queueOrLose` writes to stderr and `promptOrQueue` to stdout, captured.
 * @param function_ the call whose output is captured
 */
function captured(function_: OutputCall) {
  const out: string[] = [];
  const error: string[] = [];
  withRedirectedOutput(out, error, function_);
  return { out: out.join(""), err: error.join("") };
}

function withRedirectedOutput(out: string[], error: string[], function_: OutputCall): void {
  const restore = redirectOutput(out, error);
  try {
    function_();
  } finally {
    restore();
  }
}

function redirectOutput(out: string[], error: string[]): RestoreOutput {
  const realStdoutWrite = process.stdout.write.bind(process.stdout);
  const realStderrWrite = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string) => { out.push(chunk); return true; }) as never;
  process.stderr.write = ((chunk: string) => { error.push(chunk); return true; }) as never;
  return () => { process.stdout.write = realStdoutWrite; process.stderr.write = realStderrWrite; };
}

test("#3440 (7) prompt:session tells its sender what THIS delivery did: kept, compacted or cleared", () => {
  assert.equal(say(SCENARIOS[0]), "PROMPTED ceo, context kept (not cleared)\n");
  assert.match(say(SCENARIOS[2]), /^PROMPTED ceo, context compacted \(not cleared/);
  assert.equal(say(SCENARIOS[1]), "PROMPTED ceo, on a cleared context\n", "the control: 31 minutes on, the old sentence, because it is true again");
});

test("#3440 (7) the queued-order refusal no longer says a standing seat is always cleared first", () => {
  const directory = temporaryDirectory("q-", scratch);
  const { err } = captured(() => queueOrLose({ label: LEAD, text: "x", why: "it is busy", agents: [{ label: LEAD, status: "working" }],
    sender: null, path: join(directory, "queue"), stance: "undeclared" as never }));
  assert.match(err, /QUEUED/, "it queued, so the text under test was printed");
  assert.doesNotMatch(err, /for a standing seat, which is cleared first, it also wipes/);
  assert.match(err, /under 30 minutes ago is kept or compacted, not cleared/);
});

const THROWING_CLOCK = { now: () => { throw new Error("clock read"); }, lastOrderAt: () => { throw new Error("record read"); },
  recordOrder: () => {} };

function assertPerRowNotCleared(label: string): void {
  const recording = recorder();
  assert.deepEqual(clearBeforeOrder(recording.run, label, { sleep: noSettle, contextRoot: NO_TRANSCRIPTS, clock: THROWING_CLOCK }), { sent: false, refusal: null });
  assert.deepEqual(recording.calls, [], `${label}: nothing sent`);
}

test("#3440 (8) a per-row instance never reaches the clock: it is kept whatever the record says, and a throwing clock proves it", () => {
  for (const label of ["worker-4", "reviewer-2456"]) assertPerRowNotCleared(label);
  assert.throws(() => clearBeforeOrder(recorder().run, LEAD, { sleep: noSettle, contextRoot: NO_TRANSCRIPTS, clock: THROWING_CLOCK }), /record read/);
});

test("#3440 a persistent seat never reaches the clock either: the fact is read first, the clock second", () => {
  const sessions = join(scratch, "sessions.json");
  writeFileSync(sessions, JSON.stringify({ live: [{ name: "liaison", role: "liaison", persistent: true }, { name: "ceo", role: "ceo" }] }));
  const throwing = { now: () => { throw new Error("clock read"); }, lastOrderAt: () => { throw new Error("record read"); }, recordOrder: () => {} };
  assert.equal(keepsContext("liaison", sessions), true);
  const recording = recorder();
  assert.deepEqual(prepareContext(recording.run, "liaison", { sleep: noSettle, contextRoot: NO_TRANSCRIPTS, sessions, clock: throwing }),
    { action: CONTEXT_ACTION.KEPT, refusal: null });
  assert.deepEqual(recording.calls, []);
  const big = recorder();
  assert.equal(prepareContext(big.run, "liaison", { sleep: noSettle, sessions, clock: throwing,
    contextRoot: transcriptRootFor("liaison", COMPACT_THRESHOLD_TOKENS + 1) }).action, CONTEXT_ACTION.COMPACTED, "and it still compacts over #2688's threshold");
});

test("#3440 without a clock nothing is known, so every standing seat is cleared exactly as before", () => {
  const recording = recorder();
  assert.deepEqual(clearBeforeOrder(recording.run, LEAD, { sleep: noSettle, contextRoot: transcriptRootFor(LEAD, 1) }), { sent: true, refusal: null });
  assert.deepEqual(recording.commands(), ["/clear"]);
});

test("#3440 orderClockIn: the record round-trips, and absent or garbage is cannot-tell, never recent", () => {
  const directory = join(scratch, "records");
  let at = 5_000_000;
  const clock = orderClockIn(directory, () => at);
  assert.equal(clock.lastOrderAt(LEAD), null, "no record");
  clock.recordOrder(LEAD);
  assert.equal(clock.lastOrderAt(LEAD), 5_000_000);
  assert.equal(clock.lastOrderAt("product-manager"), null, "a record is per seat");
  at = 6_000_000;
  clock.recordOrder(LEAD);
  assert.equal(clock.lastOrderAt(LEAD), 6_000_000, "the newest wins");
  const file = readdirSync(directory).find((f) => f.includes(LEAD)) ?? "";
  assert.ok(existsSync(join(directory, file)), "and it is a file in the directory the caller named");
  writeFileSync(join(directory, file), "not a number\n");
  assert.equal(clock.lastOrderAt(LEAD), null, "garbage reads as cannot tell");
});
