/**
 * The direct record is a separate file from the queue: a line shaped like a queue entry would be read back by `readHandoffs` as an order still waiting and delivered again.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { promptOrQueue as settlingPromptOrQueue } from "../../prompt-session/deliver-or-queue.ts";
import { EXIT } from "../../prompt-session/exit-codes.ts";
import { DIRECT_RECORD_FILE, directRecordPath, recordDirectDelivery } from "../../prompt-session/order-records.ts";
import { STANCE } from "../../prompt-session/stance-declaration.ts";
import { PROMPT_REFUSED_PREFIX } from "../../prompt-session/terminal-prompt.ts";
import { COMPACT_THRESHOLD_TOKENS } from "../../ticket-mode/seat-prompt/compact-threshold.ts";
import { HANDOFF_QUEUE_FILE, handoffQueuePath, readHandoffs } from "../../ticket-mode/seat-prompt/handoff-queue.ts";
import type { QuietRun, RunBody } from "../index.types.ts";
import type { LedgerDirectoryBody, StreamMute, WritableStreams } from "./prompt-session-direct-record.types.ts";
/** #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};
/** #2771: a delivery to a `reviewer-<n>` re-points that reviewer's tree first, and the default seams are REAL git on the host's
 * `~/reviews` and the primary's refs. A test that is not about the checkout injects this instead: every git call answers one head. */
const FAKE_HEAD = "d".repeat(40);
const FAKE_CHECKOUT = { git: () => `${FAKE_HEAD}\n`, exists: () => true, link: () => null, root: "/fake-reviews", repoRoot: "/fake-primary" };
/** A `reviewer-<n>` is a per-row instance, so its order reads its own transcripts to decide `/compact` (#2688); the default root is the host's real
 * `~/.claude/projects` (3.5 GB on this one, seconds per delivery). An empty root answers "cannot tell", which is never a compaction. */
const NO_TRANSCRIPTS = join(tmpdir(), "a11y-3549-no-transcripts");
const promptOrQueue: typeof settlingPromptOrQueue = (order) =>
  settlingPromptOrQueue({ checkout: FAKE_CHECKOUT, ...order, sleep: noSettle, contextRoot: NO_TRANSCRIPTS });


const agents = [{ label: "reviewer-2376", status: "idle" }, { label: "reviewer-2377", status: "working" },
  { label: "liaison", status: "working" },
  { label: "product-manager", status: "done" }];

const ORDER = "PR #2376 head is now b7fd42fe (was 4bacba26). Please re-review.";

/**
 * Asserts that the wrapper does not read the host's transcript under HOME, and that the default root would.
 * @param home the directory standing in for HOME, holding an over-threshold transcript
 */
function assertWrapperIgnoresHostTranscript(home: string): void {
  withHomeAt(home, () => {
    assert.equal(wasCompacted(promptOrQueue, {}), false, "the wrapper's empty root: nothing to compact");
    assert.equal(wasCompacted(settlingPromptOrQueue, {}), true,
      "POSITIVE CONTROL: the default root WOULD have read it, so the line above is the wrapper's doing and not an unreadable fixture");
  });
}

/**
 * Whether a send with `extra` options runs `/compact` in the agent session.
 * @param send the entry point under test
 * @param extra the options merged into the send
 */
function wasCompacted(send: typeof settlingPromptOrQueue, extra: object): boolean {
  const calls: string[][] = [];
  inLedgerDirectory((queue) => {
    quietly(() => send({ run: (commandArguments) => { calls.push(commandArguments); return ""; }, label: "reviewer-2376", text: ORDER, agents, path: queue,
      stance: STANCE.UNDECLARED, sender: "worker-tooling", checkout: FAKE_CHECKOUT, sleep: noSettle, ...extra }));
  });
  return calls.some((call) => call.includes("/compact"));
}

/**
 * Runs `body` with HOME set to `home`, and puts the real HOME back afterwards.
 * @param home the directory to use as HOME
 * @param body what to run while HOME is `home`
 */
function withHomeAt<T>(home: string, body: RunBody<T>): T {
  const realHome = process.env.HOME;
  try {
    process.env.HOME = home;
    return body();
  } finally {
    process.env.HOME = realHome;
  }
}

/**
 * Writes an over-threshold transcript for a `reviewer-2376` session under `home/.claude/projects`.
 * @param home the directory standing in for HOME
 */
function writeHostTranscript(home: string): void {
  mkdirSync(join(home, ".claude", "projects", "p"), { recursive: true });
  writeFileSync(join(home, ".claude", "projects", "p", "t.jsonl"), `${[
    JSON.stringify({ type: "user", message: { role: "user", content: "You are `reviewer-2376`, an org session in this repository." } }),
    JSON.stringify({ type: "assistant", message: { id: "m1", model: "claude-opus-5",
      usage: { input_tokens: 5, cache_read_input_tokens: COMPACT_THRESHOLD_TOKENS + 1, cache_creation_input_tokens: 0, output_tokens: 12 } } }),
  ].join("\n")}\n`);
}

/** Run `body` with stdout and stderr captured, so a CLI-shaped function does not bury the suite's output. */
function quietly<T>(body: RunBody<T>): QuietRun<T> {
  const streams = muteStreams();
  try {
    return { value: body(), err: streams.captured() };
  } finally {
    streams.restore();
  }
}

/**
 * Silences stdout, and collects what is written to stderr; `restore` puts both streams back.
 */
function muteStreams(): StreamMute {
  const out = process.stdout.write.bind(process.stdout);
  const error = process.stderr.write.bind(process.stderr);
  let captured = "";
  const writableProcess = process as unknown as WritableStreams;
  writableProcess.stdout.write = () => true;
  writableProcess.stderr.write = (s: string) => { captured += s; return true; };
  return {
    captured: () => captured,
    restore: () => {
      writableProcess.stdout.write = out;
      writableProcess.stderr.write = error;
    },
  };
}

/** A real directory holding the queue's parent, removed afterwards whatever `body` does. */
function inLedgerDirectory(body: LedgerDirectoryBody): void {
  const directory = mkdtempSync(join(tmpdir(), "prompt-session-direct-"));
  try {
    const queue = handoffQueuePath(join(directory, "wake-ledger"));
    body(queue, directRecordPath(queue));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const lines = (path: string) => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : []);
const accepting = () => "";
const refusingPrompt = (commandArguments: string[]) => {
  if (commandArguments[2] === "agent" && commandArguments[3] === "prompt" && !commandArguments.includes("/clear")) throw new Error("agent_blocked");
  return "";
};

test("the direct record sits BESIDE the queue, under its own name", () => {
  assert.notEqual(DIRECT_RECORD_FILE, HANDOFF_QUEUE_FILE);
  assert.equal(directRecordPath("/x/y/prompt-session-handoffs"), "/x/y/prompt-session-direct");
});

test("POSITIVE CONTROL: an idle target leaves exactly one direct line naming the sender and the order", () => {
  inLedgerDirectory((queue, direct) => {
    const { value } = quietly(() => promptOrQueue({ run: accepting, label: "reviewer-2376", text: ORDER, agents,
      path: queue, stance: STANCE.UNDECLARED, sender: "worker-tooling" }));
    assert.equal(value, EXIT.OK);
    const written = lines(direct);
    assert.equal(written.length, 1, "one order, one line");
    const line = JSON.parse(written[0]);
    assert.deepEqual(Object.keys(line).toSorted(compareCodeUnits), ["cleared", "decision", "prompt", "sender", "sentAt", "session"]);
    assert.equal(line.decision, false, "the declaration is recorded (#3562): an undeclared order is not a decision");
    assert.equal(line.session, "reviewer-2376");
    assert.equal(line.sender, "worker-tooling");
    assert.equal(line.prompt, ORDER);
    assert.equal(typeof line.sentAt, "number");
    assert.equal(line.cleared, false, "a per-row instance is never cleared (#2483)");
  });
});

test("a standing seat is recorded as CLEARED, and an unknown sender as null", () => {
  inLedgerDirectory((queue, direct) => {
    quietly(() => promptOrQueue({ run: accepting, label: "product-manager", text: ORDER, agents, path: queue,
      stance: STANCE.DECISION, sender: null }));
    const line = JSON.parse(lines(direct)[0]);
    assert.equal(line.cleared, true);
    assert.equal(line.sender, null);
  });
});

test("the prompt is cut at 300 characters", () => {
  inLedgerDirectory((queue, direct) => {
    quietly(() => promptOrQueue({ run: accepting, label: "reviewer-2376", text: "x".repeat(1000), agents,
      path: queue, stance: STANCE.UNDECLARED, sender: "a" }));
    assert.equal(JSON.parse(lines(direct)[0]).prompt.length, 300);
  });
});

test("#3549 THE WRAPPER DOES NOT READ THE HOST'S TRANSCRIPTS: an over-threshold transcript under $HOME is not acted on, and IS when the root is the default", () => {
  const home = mkdtempSync(join(tmpdir(), "prompt-session-home-"));
  try {
    writeHostTranscript(home);
    assertWrapperIgnoresHostTranscript(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a direct delivery leaves the QUEUE byte-identical, so the gate cannot deliver it again", () => {
  inLedgerDirectory((queue) => {
    const before = "";
    writeFileSync(queue, before);
    quietly(() => promptOrQueue({ run: accepting, label: "reviewer-2376", text: ORDER, agents, path: queue,
      stance: STANCE.UNDECLARED, sender: "worker-tooling" }));
    assert.equal(readFileSync(queue, "utf8"), before);
    assert.deepEqual(readHandoffs(queue), []);
  });
  inLedgerDirectory((queue) => {
    quietly(() => promptOrQueue({ run: accepting, label: "reviewer-2376", text: ORDER, agents, path: queue,
      stance: STANCE.UNDECLARED, sender: "worker-tooling" }));
    assert.equal(existsSync(queue), false, "and does not create one");
  });
});

test("TWIN CONTROL: a busy target queues the order and leaves NO direct line", () => {
  inLedgerDirectory((queue, direct) => {
    const { value } = quietly(() => promptOrQueue({ run: accepting, label: "liaison", text: ORDER, agents,
      path: queue, stance: STANCE.ORDER, sender: "worker-tooling" }));
    assert.equal(value, EXIT.QUEUED);
    assert.equal(readHandoffs(queue).length, 1, "the queue entry is the non-empty case");
    assert.deepEqual(lines(direct), []);
  });
});

test("TWIN CONTROL: a prompt refused at the last moment queues it and leaves NO direct line", () => {
  inLedgerDirectory((queue, direct) => {
    const { value } = quietly(() => promptOrQueue({ run: refusingPrompt, label: "liaison", text: ORDER, agents: [{ label: "liaison", status: "idle" }],
      path: queue, stance: STANCE.ORDER, sender: "worker-tooling" }));
    assert.equal(value, EXIT.QUEUED);
    assert.equal(readHandoffs(queue).length, 1);
    assert.deepEqual(lines(direct), [], `no ${PROMPT_REFUSED_PREFIX.trim()} order is also a delivered one`);
  });
});

test("a busy target nothing delivers a queue to is refused, with no queue entry and NO direct line; so is one whose prompt is refused at the last moment", () => {
  for (const [label, run] of [["reviewer-2377", accepting], ["reviewer-2376", refusingPrompt]] as const) {
    inLedgerDirectory((queue, direct) => {
      const { value, err } = quietly(() => promptOrQueue({ run, label, text: ORDER, agents, path: queue, stance: STANCE.UNDECLARED, sender: "worker-tooling" }));
      assert.equal(value, EXIT.REFUSED, label);
      assert.match(err, /THIS ORDER WAS NOT SENT/);
      assert.equal(existsSync(queue), false);
      assert.deepEqual(lines(direct), []);
    });
  }
});

test("a failed append does not fail the delivery, and says so on stderr", () => {
  inLedgerDirectory((queue) => {
    const blocker = join(queue, "..", "blocker");
    writeFileSync(blocker, "");
    const path = join(blocker, "prompt-session-handoffs");
    const { value, err } = quietly(() => promptOrQueue({ run: accepting, label: "reviewer-2376", text: ORDER, agents,
      path, stance: STANCE.UNDECLARED, sender: "worker-tooling" }));
    assert.equal(value, EXIT.OK, "the order went, so it is not reported lost");
    assert.match(err, /WAS delivered, but its record could not be written to .*prompt-session-direct/);
    assert.match(err, /Do not send it again/);
  });
});

test("recordDirectDelivery reports whether it wrote", () => {
  inLedgerDirectory((queue) => {
    assert.equal(quietly(() => recordDirectDelivery(queue, { label: "reviewer-2376", text: ORDER,
      sender: "a", cleared: false })).value, true);
  });
});

test("a queued order says what will deliver it, the chat listener; an order nothing would deliver is refused and never promised", () => {
  const busy = [{ label: "liaison", status: "blocked" }, { label: "product-manager", status: "working" }];
  inLedgerDirectory((queue) => {
    const saidFor = (label: string) => quietly(() => promptOrQueue({ run: accepting, label, text: ORDER, agents: busy, path: queue, stance: STANCE.DECISION, sender: "worker-tooling" }));
    const [queued, refused] = [saidFor("liaison"), saidFor("product-manager")];
    assert.deepEqual([queued.value, refused.value], [EXIT.QUEUED, EXIT.REFUSED]);
    assert.match(queued.err, /the chat listener tries "liaison" again every minute/);
    assert.match(refused.err, /run it again when "product-manager" is between tasks/);
    assert.deepEqual(readHandoffs(queue).map((entry) => entry.session), ["liaison"]);
  });
});
