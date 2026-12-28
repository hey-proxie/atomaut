/** HEY-426: the level of every code herdr refuses `agent prompt` with, for a sender that sends the text again and one that does not. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { shapeOf } from "../monitoring/own-journal/rules.ts";
import { boardLogOf } from "../ticket-mode/board-log/board-log-capture.ts";
import { herdrAnswer } from "./herdr-runner.ts";
import { atRefusalLevel, PROMPT_REFUSALS } from "./prompt-refusals.ts";

const refusal = (code: string): string => `{"error":{"code":"${code}","message":"refused"},"id":"cli:agent:prompt"}\n`;

/** Each code, and the level of a refusal whose text is sent again and of one whose text is not. */
const LEVELS: readonly (readonly [string, "info" | "error", "error"])[] = [
  ["agent_blocked", "info", "error"],
  ["agent_not_ready", "info", "error"],
  ["agent_not_found", "error", "error"],
  ["pane_not_found", "error", "error"],
  ["agent_target_ambiguous", "error", "error"],
  ["empty_agent_prompt", "error", "error"],
  ["invalid_request", "error", "error"],
  ["agent_prompt_failed", "error", "error"],
  ["timeout", "error", "error"],
  ["server_not_running", "error", "error"],
  ["server_unavailable", "error", "error"],
  ["agent_prompt_stalled", "error", "error"],
  ["agent_not_running", "error", "error"],
  ["agent_not_idle", "error", "error"],
  ["a_code_of_a_later_herdr", "error", "error"],
  ["agent_blocked_failure", "error", "error"],
];

/** The journal's lines for a prompt refused with `code`: herdr's, then the sender's own, levelled as `sender` levels it. */
async function journalOf(code: string, sender: "sends-again" | "sends-once"): Promise<string[]> {
  const isSentAgain = sender === "sends-again";
  const answer = { status: 1, stdout: "", stderr: refusal(code) };
  const reason = answer.stderr.slice(0, 120).trim();
  const sentence = `NBF-1 could not be told: ${reason}`;
  const said = await boardLogOf(async () => {
    assert.throws(() => herdrAnswer(["agent", "prompt", "w1", "text"], answer, { resent: isSentAgain }), new RegExp(code));
    process.stderr.write(`${isSentAgain ? atRefusalLevel(sentence, reason) : sentence}\n`);
  });
  return said.join("").split("\n").filter(Boolean);
}

const levelsOf = (lines: string[]) => lines.map((line) => shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-instance.service" }, line).level);

test("HEY-426: every listed code has its level here", () => {
  const listed = new Set(LEVELS.map(([code]) => code));
  assert.deepEqual(Object.keys(PROMPT_REFUSALS).filter((code) => !listed.has(code)), []);
});

for (const [code, sentAgain, sentOnce] of LEVELS) {
  test(`HEY-426: ${code} is ${sentAgain} when the text is sent again and ${sentOnce} when it is not`, async () => {
    const again = levelsOf(await journalOf(code, "sends-again"));
    assert.deepEqual(new Set(again), new Set([sentAgain]));
    const once = levelsOf(await journalOf(code, "sends-once"));
    assert.equal(once.at(-1), sentOnce);
    assert.equal(once.includes("info"), false);
  });
}

test("HEY-426: a waiting refusal of a text sent again is one line, the sender's", async () => {
  for (const code of ["agent_blocked", "agent_not_ready"]) {
    const lines = await journalOf(code, "sends-again");
    assert.equal(lines.length, 1, code);
  }
  const once = await journalOf("agent_blocked", "sends-once");
  assert.equal(once.length, 2);
});

test("HEY-426: a plain reason naming a waiting code is levelled, and one that names none is unchanged", () => {
  assert.equal(atRefusalLevel("not told: error: agent_blocked", "error: agent_blocked"), "not told: error: agent_blocked level=info");
  assert.equal(atRefusalLevel("not told", new Error("spawn herdr ETIMEDOUT")), "not told");
  assert.equal(atRefusalLevel("not told", new Error("Command failed: herdr agent prompt w1 fix agent_blocked")), "not told");
});
