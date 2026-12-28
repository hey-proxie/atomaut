/**
 * #4740: A PERSISTENT SEAT IS STARTED WITH THE MODEL, EFFORT AND AUTOCOMPACT ITS ROSTER ENTRY DECLARES.
 *
 * The chairman switched the liaison to Haiku 5.5 / high by hand (#4627), and a restart threw that away because a seat's start was the fixed
 * `SEAT_START_FLAGS`. The fields are optional, so the controls here are the two directions of one claim: a seat that declares them is started
 * with exactly those flags, and a seat that declares none is started with the argv the launcher built before this row, byte for byte.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { SEAT_START_FLAGS, seatStartFlags } from "../../ticket-mode/liaison/seat-launch.ts";
import { HAIKU_AUTOCOMPACT_WINDOW_TOKENS, HAIKU_MODEL_ID } from "../../worker-profile.ts";

/** The launcher's argv, written out so a change to the launcher cannot also change what these tests expect. */
const FLAGS_BEFORE = ["--model", "sonnet", "--effort", "medium", "--dangerously-skip-permissions", "--disallowedTools", "AskUserQuestion"];

const HAIKU_FIELDS = { model: HAIKU_MODEL_ID, effort: "high", autocompact: HAIKU_AUTOCOMPACT_WINDOW_TOKENS };

test("a seat with the three fields starts with exactly those flags, and every other flag unchanged", () => {
  const flags = seatStartFlags(HAIKU_FIELDS);
  assert.deepEqual(flags, ["--model", "claude-haiku-5-5", "--effort", "high", "--autocompact", "130000",
    "--dangerously-skip-permissions", "--disallowedTools", "AskUserQuestion"]);
});

test("a seat with none of the fields starts with today's argv, byte for byte", () => {
  assert.deepEqual(seatStartFlags({}), FLAGS_BEFORE);
  assert.deepEqual([...SEAT_START_FLAGS], FLAGS_BEFORE, "the constant is unchanged");
  assert.deepEqual(seatStartFlags(), FLAGS_BEFORE);
  assert.ok(!seatStartFlags({}).includes("--autocompact"), "no --autocompact unless the entry declares one");
});

test("a seat declaring only `model` changes only --model", () => {
  const flags = seatStartFlags({ model: "opus" });
  assert.deepEqual(flags, FLAGS_BEFORE.map((f) => (f === "sonnet" ? "opus" : f)));
});

test("a seat declaring only `effort` or only `autocompact` changes only that", () => {
  assert.deepEqual(seatStartFlags({ effort: "xhigh" }), FLAGS_BEFORE.map((f) => (f === "medium" ? "xhigh" : f)));
  assert.deepEqual(seatStartFlags({ autocompact: 150_000 }),
    ["--model", "sonnet", "--effort", "medium", "--autocompact", "150000", "--dangerously-skip-permissions", "--disallowedTools", "AskUserQuestion"]);
});

test("the Haiku window is the constant, not the chairman's 90,000, which would compact below the liaison's current 59k", () => {
  assert.equal(HAIKU_AUTOCOMPACT_WINDOW_TOKENS, 130_000);
  assert.ok(HAIKU_AUTOCOMPACT_WINDOW_TOKENS - 35_000 > 59_000, "the trigger lands above the seat's current context");
  assert.ok(90_000 - 35_000 < 59_000, "a literal 90,000 would trigger at 55,000, under it");
});
