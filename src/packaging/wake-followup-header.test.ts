// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearContext -- every herdr call is the injected `run`; nothing here reaches gh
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
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliver as settlingDeliver } from "../wake/fyi-queue.ts";
import { clearThenPrompt as settlingClearThenPrompt, deliveredText } from "../sessions/prompt-session.ts";
import { sessionOf } from "../accounts/token-audit.ts";
import { startedPanes } from "./started-pane.ts";

/** #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};
/** #2688: an EMPTY transcript root, so a per-row label this file reuses (`worker-2443`, `worker-4`, `reviewer-2537`,
 * all real, reused org role names on a shared host) is never compacted by a coincidence of a live session's own
 * transcript -- this file is not about the compact check, only about the header that follows the clear-skip. */
const NO_TRANSCRIPTS = join(tmpdir(), "a11y-2538-no-transcripts");
/** #2771: a delivery to a `reviewer-<n>` re-points that reviewer's tree first, and the default seams are REAL git on the host's
 * `~/reviews` and the primary's refs. A test that is not about the checkout injects this instead: every git call answers one head. */
const FAKE_HEAD = "d".repeat(40);
const FAKE_CHECKOUT = { git: () => `${FAKE_HEAD}\n`, exists: () => true, link: () => null, root: "/fake-reviews", repoRoot: "/fake-primary" };
type DeliverCall = {
  orders: Parameters<typeof settlingDeliver>[0]; agents: Parameters<typeof settlingDeliver>[1]["agents"];
  roster: Parameters<typeof settlingDeliver>[1]["roster"]; deps: Parameters<typeof settlingDeliver>[2];
};
type ClearThenPromptCall = {
  run: Parameters<typeof settlingClearThenPrompt>[0]; label: Parameters<typeof settlingClearThenPrompt>[1]["label"];
  text: Parameters<typeof settlingClearThenPrompt>[1]["text"]; options: Parameters<typeof settlingClearThenPrompt>[2];
};
const deliver = (call: DeliverCall) =>
  settlingDeliver(call.orders, { agents: call.agents, roster: call.roster }, { contextRoot: NO_TRANSCRIPTS, checkout: FAKE_CHECKOUT, ...call.deps, sleep: noSettle });
const clearThenPrompt = (call: ClearThenPromptCall) =>
  settlingClearThenPrompt(call.run, { label: call.label, text: call.text }, { contextRoot: NO_TRANSCRIPTS, ...call.options, sleep: noSettle });

const PREAMBLE_PHRASES = ["Before you start", "Work autonomously", "ENDING YOUR TURN"];
const ROSTER = ["worker-capture", "worker-judge", "worker-tooling"];
const agents = (labels: string[]) => labels.map((label) => ({ label, status: "idle" }));
const count = (text: string, phrase: string) => text.split(phrase).length - 1;
const counts = (text: string) => PREAMBLE_PHRASES.map((p) => count(text, p));

const ORDER_TEXT = "#2537 at `b778b0cb` has FAILING checks and is blocked.";
/** #4068: the instant `deliver` mints the order id at, injected so the header can be pinned whole. */
const DELIVERED_AT = 1_791_000_000_000;
const order = (session: string, extra: object = {}) => ({ session, cause: "pr-checks-failing",
  causeKey: `${session}/pr-checks-failing/pr-2537/b778b0cb`, prompt: ORDER_TEXT, ...extra });

test("#2538 a STARTED target gets the FULL preamble, once", () => {
  const recording = recorder();
  const got = deliver({ orders: [{ session: "engineers", cause: "ready-row-unclaimed", causeKey: "engineers/ready-row-unclaimed/2131",
    prompt: "Ready row #2131 is unclaimed." }], agents: agents([]), roster: ROSTER, deps: { run: recording.run } });
  assert.deepEqual(got.refused, []);
  const [typed] = recording.ordered("worker-capture");
  assert.ok(typed, "the started process was given its order, so the counts below are not an empty run");
  assert.deepEqual(counts(typed).slice(1), [1, 1], "a process that started knowing nothing is told everything, once");
  assert.ok(typed.startsWith("You are `worker-capture`"));
});

test("#2538 a CLEARED standing singleton gets the FULL preamble -- the positive control", () => {
  const recording = recorder();
  const got = deliver({ orders: [order("worker-tooling")], agents: agents(["worker-tooling"]), roster: ROSTER, deps: { run: recording.run } });
  assert.deepEqual(got.refused, []);
  assert.deepEqual(recording.cleared(), ["worker-tooling"], "it was cleared first, so its window holds nothing");
  const [typed] = recording.ordered("worker-tooling");
  assert.deepEqual(counts(typed).slice(1), [1, 1], "and it gets the autonomy paragraphs it just lost");
  assert.ok(typed.includes(ORDER_TEXT));
});

const repointNoteFor = (label: string) => label.startsWith("reviewer-")
  ? `\n\nYour checkout of #2537, \`/fake-reviews/${label}\`, has just been re-pointed to the pull request's current head \`${FAKE_HEAD.slice(0, 8)}\`.` : "";

function assertUnclearedInstanceGetsHeaderOnly(label: string) {
  const recording = recorder();
  const got = deliver({ orders: [order(label)], agents: agents([label]), roster: ROSTER, deps: { run: recording.run, now: () => DELIVERED_AT } });
  assert.deepEqual(got.refused, [], label);
  assert.deepEqual(recording.cleared(), [], `${label}: not cleared (#2483)`);
  const [typed] = recording.ordered(label);
  assert.ok(typed, `${label}: the order WAS typed`);
  assert.deepEqual(counts(typed), [0, 0, 0], `${label}: the preamble is already in its window`);
  const repointed = repointNoteFor(label);
  assert.equal(typed, `[order:wake:${label}:${DELIVERED_AT} session:${label} cause:pr-checks-failing]\n\n${ORDER_TEXT}${repointed}`,
    `${label}: exactly the header, a blank line and the order, pinned whole`);
  assert.ok(!typed.includes("still stand"), `${label}: the header no longer says what the window already holds (#3444)`);
  assert.ok(typed.length < ORDER_TEXT.length + repointed.length + 150, `${label}: nothing else rode along (${typed.length} chars)`);
}

/** A `run` that records every herdr call and answers a `workspace create` the way herdr does. */
function recorder() {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (args: string[]) => {
    calls.push(args);
    const answered = pane(args);
    if (answered !== null) return answered;
    if (args.join(" ").includes("workspace create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  const prompts = () => calls.filter((c) => c[2] === "agent" && c[3] === "prompt");
  return { run, cleared: () => prompts().filter((c) => c[5] === "/clear").map((c) => c[4]),
    ordered: (label: string) => prompts().filter((c) => c[4] === label && c[5] !== "/clear").map((c) => c[5]) };
}

test("#2538 an UNCLEARED instance's order is one header line and the order, and carries none of the three phrases", () => {
  for (const label of ["worker-2443", "worker-4", "reviewer-2537"]) {
    assertUnclearedInstanceGetsHeaderOnly(label);
  }
});

test("#2538 a RESUMED standing seat keeps its context (#2470), so it gets the header form and no clear", () => {
  const recording = recorder();
  const got = deliver({ orders: [order("worker-tooling", { resume: true })], agents: agents(["worker-tooling"]), roster: ROSTER, deps: { run: recording.run } });
  assert.deepEqual(got.refused, []);
  assert.deepEqual(recording.cleared(), [], "a resume is never preceded by a clear");
  const [typed] = recording.ordered("worker-tooling");
  assert.deepEqual(counts(typed), [0, 0, 0]);
  assert.ok(typed.startsWith("[order:wake:worker-tooling:"));
  assert.ok(!typed.includes("You are"), "a follow-up restates no identity (#4068)");
});

test("#2538 a process this tick STARTED for a resume is NEW, and is briefed in full", () => {
  const recording = recorder();
  deliver({ orders: [{ session: "engineers", cause: "ready-row-unclaimed", causeKey: "engineers/ready-row-unclaimed/2131",
    prompt: "Ready row #2131 is unclaimed.", resume: true }], agents: agents([]), roster: ROSTER, deps: { run: recording.run } });
  const [typed] = recording.ordered("worker-capture");
  assert.deepEqual(counts(typed).slice(1), [1, 1], "`resume` says nothing about a process that has no context to keep");
});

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
