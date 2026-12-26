// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearContext -- every herdr call is the injected `run`, the claim's rows are the fake code host's, and the roster is a temp-directory fixture; nothing here reaches a pane, `gh` or a network
/**
 * The roster is a fixture, never the host's, and nothing here starts a process. A standing seat is cleared however large its transcript is, since the compact branch is for a seat that keeps its window.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { COMPACT_THRESHOLD_TOKENS, isPersistentRole, keepsContext } from "../../wake/fyi-delivery-and-limits.ts";
import { CONTEXT_ACTION, overThreshold } from "../../ticket-mode/seat-prompt/context-window.ts";
import { DRAINED_SEEN, PERSISTENT_SEEN, engineerEligibility, route } from "../../wake/exit-and-limits.ts";
import { clearBeforeOrder } from "../../wake/merge-queue-wait.ts";
import { persistentRoles } from "../../project/project-roles.ts";
import { REPO } from "../../project/project-identity.ts";
import { clearThenPrompt } from "../../sessions/prompt-session-program.ts";
import { claimRow, persistentReason } from "../../row-claim-program.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";

const noSettle = () => {};
const SEAT = "liaison";
const scratch = mkdtempSync(join(tmpdir(), "liaison-seat-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const SESSIONS = join(scratch, "sessions.json");
writeFileSync(SESSIONS, JSON.stringify({ live: [
  { name: SEAT, role: "liaison", persistent: true },
  { name: "ceo", role: "ceo" },
  { name: "worker-tooling", role: "engineer", drain: true },
] }));
/** A transcript root holding no transcript at all: "cannot tell". */
const NO_TRANSCRIPTS = join(scratch, "no-transcripts");

/**
 * A transcript root whose newest turn for `label`, on `model`, read `cacheRead` tokens (`instanceCacheRead`'s own reader).
 * @param label the seat the transcript is of
 * @param cacheRead the cache-read tokens of that turn
 * @param model the model the turn ran on
 */
function transcriptRootFor(label: string, cacheRead: number, model = "claude-opus-5") {
  const directory = mkdtempSync(join(scratch, "t-"));
  writeFileSync(join(directory, "t.jsonl"), `${[
    JSON.stringify({ type: "user", message: { role: "user", content: `You are \`${label}\`, an org session in this repository.` } }),
    JSON.stringify({ type: "assistant", message: { id: "m1", model,
      usage: { input_tokens: 5, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 12 } } }),
  ].join("\n")}\n`);
  return directory;
}

/** A `run` recording every herdr call; `typed()` is what each session was sent, in order. */
function recorder() {
  const calls: string[][] = [];
  return { calls,
    run: (arguments_: string[]) => { calls.push(arguments_); return "{}"; },
    typed: () => calls.filter((c) => c[2] === "agent" && c[3] === "prompt").map((c) => `${c[4]}: ${c[5]}`) };
}

describe("the roster fact", () => {
  test("persistentRoles reads the mark from the file, whatever the role, and only the mark", () => {
    assert.deepEqual(persistentRoles(SESSIONS), [SEAT]);
    assert.equal(isPersistentRole(SEAT, SESSIONS), true);
    assert.equal(isPersistentRole("ceo", SESSIONS), false, "CONTROL: an entry without the fact is not persistent");
    assert.equal(isPersistentRole("worker-4", SESSIONS), false, "CONTROL: an address the roster does not list is not persistent");
  });

  test("keepsContext is true for a persistent seat and a per-row instance, false for a standing seat", () => {
    assert.equal(keepsContext(SEAT, SESSIONS), true);
    assert.equal(keepsContext("worker-11", SESSIONS), true, "a per-row instance, as before");
    assert.equal(keepsContext("ceo", SESSIONS), false, "CONTROL");
  });
});

describe("clearBeforeOrder", () => {
  test("(1) a persistent seat is sent no /clear and `sent` is false", () => {
    const recording = recorder();
    assert.deepEqual(clearBeforeOrder(recording.run, SEAT, { sleep: noSettle, contextRoot: NO_TRANSCRIPTS, sessions: SESSIONS }), { sent: false, refusal: null });
    assert.deepEqual(recording.calls, []);
  });

  test("(2) over the threshold it is sent /compact and not /clear", () => {
    const recording = recorder();
    const root = transcriptRootFor(SEAT, COMPACT_THRESHOLD_TOKENS + 1);
    assert.deepEqual(clearBeforeOrder(recording.run, SEAT, { sleep: noSettle, contextRoot: root, sessions: SESSIONS }), { sent: false, refusal: null });
    assert.deepEqual(recording.typed(), [`${SEAT}: /compact`]);
  });

  test("(2) CONTROL: AT the threshold, nothing is sent", () => {
    const recording = recorder();
    clearBeforeOrder(recording.run, SEAT, { sleep: noSettle, contextRoot: transcriptRootFor(SEAT, COMPACT_THRESHOLD_TOKENS), sessions: SESSIONS });
    assert.deepEqual(recording.calls, []);
  });

  test("(3) with no readable transcript it sends nothing -- cannot tell is never assumed big", () => {
    const recording = recorder();
    clearBeforeOrder(recording.run, SEAT, { sleep: noSettle, contextRoot: NO_TRANSCRIPTS, sessions: SESSIONS });
    assert.deepEqual(recording.calls, []);
  });

  test("(5) CONTROL: the same fixture roster still /clears a standing seat without the fact", () => {
    const recording = recorder();
    assert.deepEqual(clearBeforeOrder(recording.run, "ceo", { sleep: noSettle, contextRoot: NO_TRANSCRIPTS, sessions: SESSIONS }), { sent: true, refusal: null });
    assert.deepEqual(recording.typed(), ["ceo: /clear"]);
    const big = recorder();
    clearBeforeOrder(big.run, "ceo", { sleep: noSettle, contextRoot: transcriptRootFor("ceo", COMPACT_THRESHOLD_TOKENS * 2), sessions: SESSIONS });
    assert.deepEqual(big.typed(), ["ceo: /clear"]);
  });

  test("(5) CONTROL: a per-row instance behaves as before -- no clear, compacted over the threshold", () => {
    const quiet = recorder();
    assert.deepEqual(clearBeforeOrder(quiet.run, "worker-11", { sleep: noSettle, contextRoot: NO_TRANSCRIPTS, sessions: SESSIONS }), { sent: false, refusal: null });
    assert.deepEqual(quiet.calls, []);
    const big = recorder();
    clearBeforeOrder(big.run, "worker-11", { sleep: noSettle, contextRoot: transcriptRootFor("worker-11", COMPACT_THRESHOLD_TOKENS + 1), sessions: SESSIONS });
    assert.deepEqual(big.typed(), ["worker-11: /compact"]);
  });

  test("a refused /compact is passed through, and the order is still not preceded by a /clear", () => {
    const got = clearBeforeOrder(refusing, SEAT, { sleep: noSettle, contextRoot: transcriptRootFor(SEAT, COMPACT_THRESHOLD_TOKENS + 1), sessions: SESSIONS });
    assert.equal(got.sent, false);
    assert.match(String(got.refusal), /no such agent/);
  });
});

const refusing = () => { throw new Error("herdr: no such agent"); };

describe("clearThenPrompt (the prompt:session path goes through the same function)", () => {
  test("a persistent seat's order is typed with no /clear, as a follow-up; `ceo`'s is typed after a /clear", () => {
    const seat = recorder();
    assert.equal(clearThenPrompt(seat.run, { label: SEAT, text: "the chairman says hello" }, { sleep: noSettle, contextRoot: NO_TRANSCRIPTS, sessions: SESSIONS }), null);
    assert.equal(seat.typed().length, 1, "one prompt and no /clear");
    assert.match(seat.typed()[0], /^liaison: .*the chairman says hello/s);
    assert.ok(seat.typed().every((t) => !t.endsWith(": /clear")));

    const ceo = recorder();
    clearThenPrompt(ceo.run, { label: "ceo", text: "the chairman says hello" }, { sleep: noSettle, contextRoot: NO_TRANSCRIPTS, sessions: SESSIONS });
    assert.equal(ceo.typed()[0], "ceo: /clear", "CONTROL: the clear is the first thing a standing seat is sent");
    assert.equal(ceo.typed().length, 2);
  });
});

const eligibility = () => engineerEligibility({ persistent: (label) => isPersistentRole(label, SESSIONS), drained: ["worker-tooling"],
  lookup: () => [] });

describe("the seat is never offered a row, and cannot claim one", () => {

  test("(4) `route` skips an idle persistent seat for the pool and names why", () => {
    const agents = [{ label: SEAT, status: "idle" }];
    const got = route("engineers", agents, { roster: [SEAT], ineligibleReason: eligibility() });
    assert.ok("refusal" in got, "no engineer is free");
    assert.match(got.refusal, new RegExp(PERSISTENT_SEEN.replaceAll(/[()#]/g, String.raw`\$&`)));
  });

  test("(4) CONTROL: the same pool offers an idle engineer, and the seat is skipped in favour of it", () => {
    const agents = [{ label: SEAT, status: "idle" }, { label: "worker-4", status: "idle" }];
    assert.deepEqual(route("engineers", agents, { roster: [SEAT, "worker-4"], ineligibleReason: eligibility() }), { label: "worker-4" });
    assert.equal(eligibility()("worker-tooling"), DRAINED_SEEN, "CONTROL: the drain's refusal is unchanged beside it");
  });

  test("(4) an order addressed to the seat BY NAME still reaches it: deliberate orders are the only ones that do", () => {
    assert.deepEqual(route(SEAT, [{ label: SEAT, status: "idle" }], { roster: [], ineligibleReason: eligibility() }), { label: SEAT });
  });

  test("(4) row-claim refuses it, naming `persistent`, before a single write", () => {
    const watch = watchRowClaim(3415);
    try {
      const got = claimRow(3415, SEAT, { persistent: true });
      assertPersistentClaimRefused(got, watch);
    } finally {
      forgetActivation();
    }
  });

  test("(4) CONTROL: the refusal is the fact's, not every session's", () => {
    assert.equal(persistentReason("worker-4", { persistent: false }), null);
    assert.match(String(persistentReason(SEAT, { persistent: true })), /persistent/);
  });
});

describe("the threshold follows the seat's model", () => {
  test("a Sonnet seat is kept at 130k and compacted past half its 1M window; another model is compacted past 120k", () => {
    assert.equal(overThreshold(SEAT, transcriptRootFor(SEAT, 130_000, "claude-sonnet-5-5")), CONTEXT_ACTION.KEPT);
    assert.equal(overThreshold(SEAT, transcriptRootFor(SEAT, 600_000, "claude-sonnet-5-5")), CONTEXT_ACTION.COMPACTED);
    assert.equal(overThreshold(SEAT, transcriptRootFor(SEAT, 130_000, "claude-opus-5")), CONTEXT_ACTION.COMPACTED);
    assert.equal(overThreshold(SEAT, transcriptRootFor(SEAT, 110_000, "claude-haiku-5")), CONTEXT_ACTION.KEPT);
  });
});

function assertPersistentClaimRefused(got: ReturnType<typeof claimRow>, { fake, watched }: ReturnType<typeof watchRowClaim>) {
  assert.equal(got.claimed, false);
  assert.match(String((got as any).reason), /persistent/);
  assert.deepEqual(watched.calls.map((c) => c.op), ["readRestRow"], "one read of the row and nothing written");
  assert.equal(watched.calls[0].request.number, 3415, "the read is REST, of the row being claimed");
  assert.deepEqual(fake.rowsWorld.rows.get(3415)!.labels, ["ready"], "and the row is as it was");
}

function watchRowClaim(number: number) {
  const fake = createFakeCodeHost();
  fake.rowsWorld.repo = REPO;
  fake.rowsWorld.rows.set(number, fakeRow(fake.rowsWorld, number, { title: "t", labels: ["ready"] }));
  const watched = watchedRows(fake);
  substituteCodeHost(watched.host);
  return { fake, watched };
}
