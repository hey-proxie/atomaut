/**
 * #2538: THE FIRST-CONTACT PREAMBLE GOES ON A SESSION'S FIRST ORDER ONLY (chairman, relayed by `ceo`, 2026-09-25).
 * `worker-2443`'s second order arrived wrapped in the WHOLE preamble again -- "Before you start", "Work autonomously",
 * "ENDING YOUR TURN", ~1,640 chars -- into a context that already held it. Since #2483 a per-row instance is never
 * cleared, so every copy stays.
 *
 * DRIVEN THROUGH `deliver` AND `clearThenPrompt`, the two paths that type an order, because a phrase grep over
 * `addressed` alone would pass with `deliver` never asking for the header. THE FIVE FORMS are each one test below, and
 * the positive control (a cleared standing seat DOES get the preamble) sits in the same file: a header given to
 * everybody would pass the follow-up half by removing the preamble altogether.
 */
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { sessionOf } from "../../accounts/token-audit/transcript-turns.ts";
import { clearThenPrompt as settlingClearThenPrompt, deliveredText } from "../../sessions/prompt-session-program.ts";
import { startedPanes } from "../started-programs/started-pane.ts";
import type { ClearThenPromptCall } from "./wake-followup-header.types.ts";

/** #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};
/** #2688: an EMPTY transcript root, so a per-row label this file reuses (`worker-2443`, `worker-4`, `reviewer-2537`,
 * all real, reused org role names on a shared host) is never compacted by a coincidence of a live session's own
 * transcript -- this file is not about the compact check, only about the header that follows the clear-skip. */
const NO_TRANSCRIPTS = join(tmpdir(), "a11y-2538-no-transcripts");
const clearThenPrompt = (call: ClearThenPromptCall) =>
  settlingClearThenPrompt(call.run, { label: call.label, text: call.text }, { contextRoot: NO_TRANSCRIPTS, ...call.options, sleep: noSettle });

const PREAMBLE_PHRASES = ["Before you start", "Work autonomously", "ENDING YOUR TURN"];
const count = (text: string, phrase: string) => text.split(phrase).length - 1;
const counts = (text: string) => PREAMBLE_PHRASES.map((p) => count(text, p));

const ORDER_TEXT = "#2537 at `b778b0cb` has FAILING checks and is blocked.";

/** A `run` that records every herdr call and answers a `workspace create` the way herdr does. */
function recorder() {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (commandArguments: string[]) => {
    calls.push(commandArguments);
    const answered = pane(commandArguments);
    if (answered !== null) return answered;
    if (commandArguments.join(" ").includes("workspace create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  const prompts = () => calls.filter((c) => c[2] === "agent" && c[3] === "prompt");
  return { run, cleared: () => prompts().filter((c) => c[5] === "/clear").map((c) => c[4]),
    ordered: (label: string) => prompts().filter((c) => c[4] === label && c[5] !== "/clear").map((c) => c[5]) };
}

test("#2538 token-audit still attributes a transcript that opens on a follow-up to its session", () => {
  const header = deliveredText({ label: "worker-2443", text: ORDER_TEXT, sender: null }, { followUp: true });
  const full = deliveredText({ label: "worker-2443", text: ORDER_TEXT, sender: null });
  assert.equal(sessionOf(header), "worker-2443", "the header names the session in the words `sessionOf` reads");
  assert.equal(sessionOf(full), "worker-2443", "and the full form is unchanged");
  assert.equal(sessionOf(ORDER_TEXT), null, "CONTROL: an order with no name is NOT attributed, so the two above prove the header");
});

test("#2538 clearThenPrompt: an instance gets the header; a standing seat, cleared, gets the whole preamble", () => {
  const instance = recorder();
  assert.equal(clearThenPrompt({ run: instance.run, label: "worker-2443", text: "Rebase on main.", options: { sender: "ceo" } }), null);
  const [typedToInstance] = instance.ordered("worker-2443");
  assert.deepEqual(counts(typedToInstance), [0, 0, 0]);
  assert.ok(typedToInstance.startsWith("[session:worker-2443 cause:none]"), "a `prompt:session` order has no ledger line, so it names no order id");
  assert.ok(typedToInstance.includes("Sent to you by `ceo`"), "the asker still travels");

  const standing = recorder();
  assert.equal(clearThenPrompt({ run: standing.run, label: "worker-tooling", text: "Rebase on main.", options: { sender: "ceo" } }), null);
  assert.deepEqual(standing.cleared(), ["worker-tooling"]);
  const [typedToSeat] = standing.ordered("worker-tooling");
  assert.deepEqual(counts(typedToSeat).slice(1), [1, 1], "POSITIVE CONTROL: the cleared seat is told everything");
});

test("#2538 deliveredText defaults to the FULL form: a caller that says nothing about the window briefs in full", () => {
  assert.deepEqual(counts(deliveredText({ label: "worker-tooling", text: "hello", sender: null })).slice(1), [1, 1]);
  assert.deepEqual(counts(deliveredText({ label: "worker-2443", text: "hello", sender: null }, { followUp: true })), [0, 0, 0]);
});
