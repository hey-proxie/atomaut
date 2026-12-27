/** HEY-471: how Claude Code's self-block notice is told apart from the lines around it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readSafetyPrompt } from "./safety-prompt.ts";

const UNENDED = "⚠ Claude Code will automatically block this request in 1:00";
const ENDED = `${UNENDED}, to avoid holding up an unattended session`;

/** What the board reads of a dialog asking a question, with `lines` above its choices. */
function read(...lines: readonly string[]) {
  const prompt = readSafetyPrompt(["─".repeat(60), ...lines, "❯ 1. Postgres", "  2. SQLite", "Enter to confirm"].join("\n"));
  assert.equal(prompt?.kind, "unrecognised");
  return prompt as Extract<typeof prompt, { kind: "unrecognised" }>;
}

test("HEY-471: a line under the notice's last words stays in the dialog", () => {
  assert.ok(read("Which one?", "", ENDED, "Pick with care").dialog.includes("Pick with care"));
});

test("HEY-471: a notice with no last words ends at a blank line, at the question, and before another warning", () => {
  assert.ok(read(UNENDED, "", "Pick with care", "Which one?").dialog.includes("Pick with care"));
  assert.ok(read(UNENDED, "Do you want to go on?").dialog.includes("Do you want to go on?"));
  assert.ok(read(UNENDED, "⚠ It writes outside the folder", "Which one?").dialog.includes("writes outside"));
});

test("HEY-471: a notice is read over four wrapped lines, and not over five", () => {
  assert.equal(read("Which one?", "", "⚠ Claude Code", "will", "automatically", "block this in 1:00").blocksInMs, 60_000);
  assert.equal(read("Which one?", "", "⚠ Claude", "Code", "will", "automatically", "block this in 1:00").blocksInMs, undefined);
});

test("HEY-471: the first line is the question under a notice, and the notice when the paragraph holds nothing else", () => {
  assert.equal(read(ENDED, "Which one?").firstLine, "Which one?");
  assert.equal(read("Which one?", "", ENDED).firstLine, ENDED);
});
