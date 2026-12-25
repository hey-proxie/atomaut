// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure choices, and a state file in a temporary folder
/** HEY-397: which engine a review starts on, and the return to Codex at the reset. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { temporaryDirectory } from "../../../src/lib/tmp-fixture.ts";
import type { CodexLimits } from "../../../src/ticket-mode/review-limits/codex-limits.types.ts";
import { spentWindows } from "../../../src/ticket-mode/review-limits/limit-rules.ts";
import { chooseEngine, claudeModelFor, codexHoldUntil, UNKNOWN_HOLD_MS } from "./engine-choice.ts";
import { enginesPath, holdEngine, keepSeat, readEngines, seatEngineAt } from "./engine-state.ts";

const NOW = Date.parse("2026-12-25T12:00:00Z");
const RESET = Date.parse("2026-12-26T22:02:00Z");
const FIVE_HOUR_RESET = Date.parse("2026-12-25T14:00:00Z");

const limits = (week: number, fiveHour = 10): CodexLimits => ({ kind: "read", at: NOW, fiveHour: { usedPercent: fiveHour, resetsAt: FIVE_HOUR_RESET }, week: { usedPercent: week, resetsAt: RESET } });
const engineAt = (reading: CodexLimits, { now = NOW, holds = {}, fallback = true } = {}) => chooseEngine({ spent: spentWindows(reading, now), holds, fallback, now });

test("Codex while under 3% is not reached, Claude above 97 in either window", () => {
  assert.deepEqual(engineAt(limits(97, 97)), { engine: "codex" });
  assert.deepEqual(engineAt(limits(98)), { engine: "claude" });
  assert.deepEqual(engineAt(limits(10, 98)), { engine: "claude" });
});

test("a reading that is missing or unreadable does not count as spent", () => {
  assert.deepEqual(engineAt({ kind: "missing" }), { engine: "codex" });
  assert.deepEqual(engineAt({ kind: "unreadable", why: "x" }), { engine: "codex" });
});

test("without the setting a spent Codex refuses, with what is spent and the reset in UTC", () => {
  assert.deepEqual(engineAt(limits(98), { fallback: false }), { refusal: "Codex's weekly limit is spent until 2026-12-26 22:02Z, and no tickets.providers.reviewer.fallbackEngine is set, so a review starts after that" });
});

test("Claude one second before the reset, Codex one second after, also from an old reading", () => {
  assert.deepEqual(engineAt(limits(98), { now: RESET - 1000 }), { engine: "claude" });
  assert.deepEqual(engineAt(limits(98), { now: RESET + 1000 }), { engine: "codex" });
});

test("a hold from a limit message returns at its end, also after the state file is read again", () => {
  const file = { stateDir: temporaryDirectory("engines-"), log: () => {} };
  holdEngine(file, "codex", { until: RESET });
  holdEngine(file, "codex", { until: NOW });
  const { holds } = readEngines(file);
  assert.deepEqual(holds, { codex: RESET }, "a shorter hold does not cut the longer one");
  assert.deepEqual(engineAt({ kind: "missing" }, { holds, now: RESET - 1000 }), { engine: "claude" });
  assert.deepEqual(engineAt({ kind: "missing" }, { holds, now: RESET + 1000 }), { engine: "codex" });
});

test("both spent: the refusal names both and the earlier return", () => {
  const answer = engineAt(limits(98), { holds: { claude: NOW + 3_600_000 } });
  assert.deepEqual(answer, { refusal: "Codex's weekly limit is spent until 2026-12-26 22:02Z, and Claude Code's limit is spent until 2026-12-25 13:00Z, so a review starts again at 2026-12-25 13:00Z" });
});

test("a limit message holds Codex to the later spent reset, or an hour when none is on record", () => {
  assert.equal(codexHoldUntil(spentWindows(limits(98, 98), NOW), NOW), RESET);
  assert.equal(codexHoldUntil(spentWindows(limits(10, 98), NOW), NOW), FIVE_HOUR_RESET);
  assert.equal(codexHoldUntil(spentWindows(limits(10), NOW), NOW), NOW + UNKNOWN_HOLD_MS);
  assert.equal(codexHoldUntil(spentWindows({ kind: "missing" }, NOW), NOW), NOW + UNKNOWN_HOLD_MS);
});

test("Claude reviews on a model that did not write the change", () => {
  assert.equal(claudeModelFor(undefined), "opus");
  assert.equal(claudeModelFor(["sonnet"]), "opus");
  assert.equal(claudeModelFor(["claude-opus-5-5"]), "sonnet");
  assert.equal(claudeModelFor(["opus", "claude-haiku-5-5"]), "sonnet");
  assert.equal(claudeModelFor(["sonnet", "claude-sonnet-5-5", "claude-opus-5-5"]), "opus", "both wrote: the run's model decides");
});

test("a state file that cannot be read is said and holds nothing", () => {
  const said: string[] = [];
  const file = { stateDir: temporaryDirectory("engines-"), log: (line: string) => said.push(line) };
  writeFileSync(enginesPath(file.stateDir), "{");
  assert.deepEqual(readEngines(file), { holds: {}, seats: {}, counted: {} });
  assert.match(said.join("\n"), /could not be read, so no engine is held/);
});

test("a seat's engine is its head's only", () => {
  const file = { stateDir: temporaryDirectory("engines-"), log: () => {} };
  keepSeat(file, "reviewer-7", { head: "h1", engine: "claude", model: "opus" });
  assert.deepEqual(seatEngineAt(file, "reviewer-7", "h1"), { head: "h1", engine: "claude", model: "opus" });
  assert.equal(seatEngineAt(file, "reviewer-7", "h2"), null);
});

test("a seat's limit message holds once, until the seat is started again", () => {
  const file = { stateDir: temporaryDirectory("engines-"), log: () => {} };
  const seat = { label: "reviewer-7", head: "h1" };
  holdEngine(file, "codex", { until: NOW, seat });
  holdEngine(file, "codex", { until: RESET, seat });
  assert.deepEqual(readEngines(file).holds, { codex: NOW }, "the same pane, looked at again");
  keepSeat(file, "reviewer-7", { head: "h1", engine: "codex", model: "m" });
  holdEngine(file, "codex", { until: RESET, seat });
  assert.deepEqual(readEngines(file).holds, { codex: RESET });
});
