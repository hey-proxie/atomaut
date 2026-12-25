// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a pure reader of pane text
/** HEY-260: what a reviewer's pane shows of its progress. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { paneProgress } from "./progress.ts";

/**
 * NOT A CAPTURE: the incident's pane was closed and no raw capture exists (HEY-260). The error line is the text the ticket quotes, placed in the Codex frame `src/sessions/pane-dialog.test.ts` uses (status row, composer, footer).
 */
const CAPACITY = readFileSync(new URL("./fixtures/capacity-pane.txt", import.meta.url), "utf8");
const LINE = "Reconnecting... 5/5 ... Selected model is at capacity. Please try a different model.";

const working = (body: string, timer = "12s") => `${body}\n\n• Working (${timer} • esc to interrupt)\n\n› Ask Codex to do anything\n\n  gpt-5.6-luna low · 62% context left\n`;

test("the capacity pane reads as a provider error", () => {
  assert.equal(paneProgress(CAPACITY).error, LINE);
});

test("two panes that differ only in the timer, the retry count and the footer have one digest; new output changes it", () => {
  const later = CAPACITY.replace("41m 3s", "55m 48s").replace("5/5", "2/5").replace("62% context", "61% context");
  assert.notEqual(later, CAPACITY);
  assert.equal(paneProgress(later).output, paneProgress(CAPACITY).output);
  assert.equal(paneProgress(working("• Ran npm test", "1m 2s")).output, paneProgress(working("◦ Ran npm test", "9m 2s")).output, "a blinking bullet is not output");
  assert.notEqual(paneProgress(working("• Ran npm test\n• Read port.ts")).output, paneProgress(working("• Ran npm test")).output);
});

test("an error quoted higher up, or inside a line of output, is no error", () => {
  const higher = working(`Selected model is at capacity\n${Array.from({ length: 6 }, (_, at) => `  line ${at}`).join("\n")}`);
  assert.equal(paneProgress(higher).error, null);
  assert.equal(paneProgress(working("• Ran grep -rn capacity\n  └ src/a.ts:3: \"Selected model is at capacity\"\n+  // rate limit reached: retry")).error, null);
});

test("an error the reviewer has moved on from, or prose that only mentions one, is no error", () => {
  assert.equal(paneProgress(working("■ stream error: idle timeout\n\n• Running npm test")).error, null);
  assert.equal(paneProgress(working("• The API client is overloaded with responsibilities.")).error, null);
});

for (const line of ["■ Our servers are currently overloaded. Please try again later.", "⚠ Rate limit reached for this model.", "■ You've hit your usage limit.", "  └ stream disconnected before completion: idle timeout", "• Reconnecting... 1/5 (3s • esc to interrupt)"]) {
  test(`Codex's own words for a provider that will not answer are an error: ${line}`, () => {
    assert.notEqual(paneProgress(working(line)).error, null);
  });
}

test("a pane with no composer is read whole", () => {
  assert.equal(paneProgress(`${LINE}\n`).error, LINE);
});

const limitedOn = (line: string, engine: "codex" | "claude") => paneProgress(working(line), engine).limited;

test("HEY-397: each engine's usage limit line is marked limited, and capacity, rate limits and quoted words are not", () => {
  assert.equal(limitedOn("■ You've hit your usage limit.", "codex"), true);
  assert.equal(limitedOn("  ⎿  You've hit your session limit · resets 3:40pm (UTC)", "claude"), true);
  assert.equal(limitedOn("  └ You've hit your usage limit.", "codex"), undefined, "a command's output that quotes it");
  assert.equal(limitedOn("■ Our servers are currently overloaded.", "codex"), undefined);
  assert.equal(limitedOn("⚠ Rate limit reached for this model.", "codex"), undefined);
});

const CLAUDE_PANE = readFileSync(new URL("./fixtures/claude-pane.txt", import.meta.url), "utf8");

test("HEY-397: a Claude pane's spinner, tip and footer change without new output", () => {
  const later = CLAUDE_PANE.replace("Zigzagging… (11s · ↓ 895 tokens", "Pondering… (48s · ↓ 2.1k tokens").replace("Try the fullscreen renderer", "Use /btw");
  assert.notEqual(later, CLAUDE_PANE);
  assert.equal(paneProgress(later, "claude").output, paneProgress(CLAUDE_PANE, "claude").output);
  assert.equal(paneProgress(CLAUDE_PANE, "claude").error, null);
});

test("HEY-397: a Codex pane is read without Claude Code's words", () => {
  assert.equal(paneProgress(working("• Ran curl\n  └ API Error: 500")).error, null);
  assert.notEqual(paneProgress(working("• Ran make\nCompiling...")).output, paneProgress(working("• Ran make")).output, "a Codex command's line is output");
  assert.notEqual(paneProgress("● API Error: 529 overloaded\n", "claude").error, null);
});
