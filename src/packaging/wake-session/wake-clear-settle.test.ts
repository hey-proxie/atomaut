// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearContext -- every herdr call is the injected `run`; nothing here reaches gh or a real session
/**
 * `clearContext` waits `CLEAR_SETTLE_MS` between `/clear` and the order: a measured production delay, since 0 s produced `Unknown command: /clear` on the live org and 5 s has margin.
 * The default `sleep` is the real one, so a default that became a no-op would make every test fast and the production path silently instant; the five seconds are paid on purpose.
 * The handoff case uses `worker-11`, since a handoff to a reviewer names no pull request and `reviewerMismatch` refuses it before any clear or compact question arises.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliver, CLEAR_SETTLE_MS } from "../../wake/fyi-queue.ts";
import { deliverHandoffs } from "../../wake/session-endings.ts";
import { COMPACT_THRESHOLD_TOKENS } from "../../wake/fyi-delivery-and-limits.ts";
import { clearThenPrompt } from "../../sessions/prompt-session-program.ts";
import { testEach } from "../../lib/test-each.ts";
import type { DirectoryBody } from "../../claims/idle-claimant-stopped.types.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";

/** A delivery fetches before it types; the fetch succeeds and says nothing. */
const quietGit = standInForFile(({ file }) => (file === "git" ? {} : undefined));
after(quietGit);

const ROSTER = ["ceo", "product-manager", "orchestrator", "worker-capture", "worker-judge", "worker-tooling"];
const agents = (labels: string[]) => labels.map((label) => ({ label, status: "idle" }));
const ORDER_TEXT = "Your PR has a refusal to answer.";
const order = (session: string) => ({ session, cause: "changes-requested", causeKey: `${session}/changes-requested/pr-2546/k`,
  prompt: ORDER_TEXT });
/** Real `~/.claude/projects` is a shared host's live state, so this fixed path keeps every test below it off the real transcripts. */
const NO_TRANSCRIPTS = join(tmpdir(), "a11y-2546-no-transcripts");

function withTranscriptRoot(label: string, cacheRead: number | undefined, check: DirectoryBody<void>): void {
  const directory = cacheRead === undefined ? NO_TRANSCRIPTS : transcriptRootFor(label, cacheRead);
  try {
    check(directory);
  } finally {
    if (cacheRead !== undefined) rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * One transcript file naming `label`, whose last turn read `cacheRead` tokens.
 * @param label the org label the transcript names
 * @param cacheRead the cache-read tokens of the last turn
 */
function transcriptRootFor(label: string, cacheRead: number): string {
  const directory = mkdtempSync(join(tmpdir(), "compact-2546-"));
  writeFileSync(join(directory, "t.jsonl"), `${[
    JSON.stringify({ type: "user", message: { role: "user", content: `You are \`${label}\`, an org session in this repository.` } }),
    JSON.stringify({ type: "assistant", message: { id: "m1", model: "claude-opus-5",
      usage: { input_tokens: 5, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 12 } } }),
  ].join("\n")}\n`);
  return directory;
}

/** One log for herdr and for the settle, so the ORDER between them is what is asserted. */
function recorder() {
  const log: string[] = [];
  const run = (commandArguments: string[]) => {
    const verb = commandArguments[3];
    const text = commandArguments[5];
    log.push(verb === "prompt" ? `prompt:${String(text).slice(0, 8)}` : verb);
    return "{}";
  };
  const sleep = (ms: number) => { log.push(`sleep:${ms}`); };
  return { log, run, sleep };
}

test("#2546 (1) the settle is EXACTLY 5000 ms, so no fast test can lower the production value", () => {
  assert.equal(CLEAR_SETTLE_MS, 5_000);
});

testEach("#2546 (2) THROUGH deliver: /clear, wait, sleep(CLEAR_SETTLE_MS), and only then the order", [
  { name: "/clear", label: "ceo", command: "/clear", cacheRead: undefined,
    between: "the settle sits BETWEEN the wait and the order, or the order is typed into the input the clear still occupies",
    notAgain: /^prompt:(?!\/clear)/ },
  { name: "#2688 /compact for an over-threshold instance", label: "reviewer-2546", command: "/compact", cacheRead: COMPACT_THRESHOLD_TOKENS + 1,
    between: "the settle sits BETWEEN the wait and the order, exactly as it does for /clear",
    notAgain: /^prompt:(?!\/compact)/ },
], (scenario) => {
  withTranscriptRoot(scenario.label, scenario.cacheRead, (directory) => {
    const recording = recorder();
    const got = deliver([order(scenario.label)], { agents: agents([scenario.label]), roster: ROSTER }, { run: recording.run, sleep: recording.sleep, record: () => {}, contextRoot: directory });
    assert.deepEqual(got.refused, [], `delivered: ${JSON.stringify(got)}`);
    assert.equal(recording.log.length, 4, `exactly four events, in order: ${JSON.stringify(recording.log)}`);
    assert.deepEqual(recording.log.slice(0, 3), [`prompt:${scenario.command}`, "wait", `sleep:${CLEAR_SETTLE_MS}`], scenario.between);
    assert.match(recording.log[3], scenario.notAgain, `the order is the last thing typed, and it is not another ${scenario.command}`);
  });
});

testEach("#2546 (2) the same seam reaches deliverHandoffs and clearThenPrompt, each waiting exactly CLEAR_SETTLE_MS once", [
  { name: "/clear", handoffLabel: "ceo", directLabel: "ceo", command: "/clear", cacheRead: undefined },
  { name: "#2688 /compact for an over-threshold instance", handoffLabel: "worker-11", directLabel: "reviewer-2546", command: "/compact",
    cacheRead: COMPACT_THRESHOLD_TOKENS + 1 },
], (scenario) => {
  withTranscriptRoot(scenario.handoffLabel, scenario.cacheRead, (handoffDirectory) => {
    withTranscriptRoot(scenario.directLabel, scenario.cacheRead, (directDirectory) => {
      const handed = recorder();
      const out = deliverHandoffs([{ id: "h1", session: scenario.handoffLabel, prompt: ORDER_TEXT, queuedAt: Date.now() }], { agents: agents([scenario.handoffLabel]), roster: ROSTER }, { run: handed.run, sleep: handed.sleep, contextRoot: handoffDirectory });
      assert.deepEqual(out.refused, [], `delivered: ${JSON.stringify(out)}`);
      assert.deepEqual(handed.log.filter((entry) => entry.startsWith("sleep")), [`sleep:${CLEAR_SETTLE_MS}`]);

      const direct = recorder();
      assert.equal(clearThenPrompt(direct.run, { label: scenario.directLabel, text: ORDER_TEXT }, { sleep: direct.sleep, contextRoot: directDirectory }), null);
      assert.deepEqual(direct.log.slice(0, 3), [`prompt:${scenario.command}`, "wait", `sleep:${CLEAR_SETTLE_MS}`]);
    });
  });
});

testEach("#2546 (2) CONTROL: a per-row instance is not cleared, so it does not settle either", [
  { name: "a per-row instance", cacheRead: undefined,
    msg: "a settle with nothing cleared before it would be five seconds spent for no reason" },
  { name: "#2688 an instance below the threshold", cacheRead: COMPACT_THRESHOLD_TOKENS,
    msg: "AT the threshold is not OVER it, so nothing is sent and nothing settles" },
], (scenario) => {
  withTranscriptRoot("reviewer-2546", scenario.cacheRead, (directory) => {
    const recording = recorder();
    deliver([order("reviewer-2546")], { agents: agents(["reviewer-2546"]), roster: ROSTER }, { run: recording.run, sleep: recording.sleep, record: () => {}, contextRoot: directory });
    assert.deepEqual(recording.log.filter((entry) => entry.startsWith("sleep") || entry === "wait"), [], scenario.msg);
    assert.equal(recording.log.length, 1, "one event: the order itself");
  });
});

testEach("#2546 (3) THE DEFAULT IS REAL: deliver with no sleep dependency waits at least CLEAR_SETTLE_MS (five seconds, on purpose)", [
  { name: "/clear", label: "ceo", cacheRead: undefined },
  { name: "#2688 /compact for an over-threshold instance", label: "reviewer-2546", cacheRead: COMPACT_THRESHOLD_TOKENS + 1 },
], (scenario) => {
  withTranscriptRoot(scenario.label, scenario.cacheRead, (directory) => {
    const recording = recorder();
    const started = process.hrtime.bigint();
    const got = deliver([order(scenario.label)], { agents: agents([scenario.label]), roster: ROSTER }, { run: recording.run, record: () => {}, contextRoot: directory });
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    assert.deepEqual(got.refused, [], `delivered: ${JSON.stringify(got)}`);
    assert.ok(elapsedMs >= CLEAR_SETTLE_MS,
      `no sleep injected, so the settle must really wait: ${elapsedMs.toFixed(0)} ms elapsed against ${CLEAR_SETTLE_MS}`);
  });
});
