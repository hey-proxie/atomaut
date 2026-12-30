import assert from "node:assert/strict";
import { test } from "node:test";

import { paneFixture } from "../fixtures/pane/pane-fixtures.ts";
import { readSafetyPrompt } from "./safety-prompt.ts";
import { declineMessage } from "./safety-prompt/decline-message.ts";
import { MAIN_RM, PANE_COLUMNS, PARSE_COMMAND, PARSE_RM, PARSE_WARNING_TEXT } from "./safety-prompt-fixture.ts";

test("A11-509: the 2.1.337 parse-safety prompt reads as a safety prompt, with its command and its warning, and without the countdown", () => {
  assert.deepEqual(readSafetyPrompt(PARSE_RM), { kind: "safety", command: PARSE_COMMAND, warning: PARSE_WARNING_TEXT, firstLine: "Do you want to proceed?" });
});

test("A11-509: a countdown that says \"automatically block\" is not quoted as the warning, as one that says \"automatically deny\" is not", () => {
  const deny = MAIN_RM.replace("automatically deny", "automatically block");
  const prompt = readSafetyPrompt(deny);
  assert.equal(prompt?.kind === "safety" && prompt.warning, "Dangerous rm operation on statically-unresolvable target: /tmp/scratch/cap/*");
});

test("A11-509: a dashed rule closes the description above it across one blank line, as 2.1.337 draws it, and not across two, or a frame", () => {
  const description = " Split empty file output into array and print it\n\n";
  const unknown = PARSE_RM.replace(PARSE_WARNING_TEXT, "A warning the board has no text for.");
  const framed = unknown.replace(description, () => `${description.trimEnd()}\n${"─".repeat(PANE_COLUMNS)}\n`);
  assert.equal(readSafetyPrompt(framed)?.kind, "unrecognised", "a frame between the description and the rule is not the 2.1.337 layout, so the bare No is not declined");
  assert.equal(readSafetyPrompt(unknown.replace(description, () => `${description}\n`))?.kind, "unrecognised", "two blank lines do not join a block to the rule below them");
});

test("A11-509: the message for the parse warning says the command could not be parsed and to rewrite it in plain bash, for both wordings of the warning", () => {
  for (const warning of [PARSE_WARNING_TEXT, "This command could not be checked for dangerous rm operations: the shell may read it differently than it was parsed."]) {
    assertParseDeclineMessage(warning);
  }
});

function assertParseDeclineMessage(warning: string): void {
  const message = declineMessage({ command: PARSE_COMMAND, warning });
  assert.match(message, /^The board answered No to a Claude Code safety prompt on your command `FILES=\(\$\{\(f\)/);
  assert.match(message, /Claude Code could not parse the command, so rewrite it in plain bash that zsh also reads/, warning);
  for (const part of ["`${(f)…}`", "`${=…}`", "`*(.)`", "`=(…)`", String.raw`xargs -d '\n' cmd < file`, "while IFS= read -r"]) assert.ok(message.includes(part), part);
  assert.ok(!message.includes("${VAR:?}"), "no guard advice: nothing here is a variable path");
}

const LONG_COMMAND = paneFixture("safety-parse-long-command");
const UNREAD_COMMAND = { kind: "safety", command: "", warning: PARSE_WARNING_TEXT, firstLine: "Do you want to proceed?" };

test("HEY-471: the parse warning with the tool heading off the pane reads as a safety prompt with no command", () => {
  assert.deepEqual(readSafetyPrompt(LONG_COMMAND), UNREAD_COMMAND);
});

test("HEY-471: a narrow pane's wrap of the warning and its notice reads the same, with nothing of the notice quoted", () => {
  const wrapped = LONG_COMMAND.replace("the way the shell will, ", "the way the shell will,\n │ ").replace("will automatically block", "will automatically\n   block").replace("holding up an ", "holding up an\n   ");
  assert.notEqual(wrapped, LONG_COMMAND);
  assert.deepEqual(readSafetyPrompt(wrapped), UNREAD_COMMAND);
});

test("HEY-471: the older wording of the parse warning is read with no heading too", () => {
  const older = "This command could not be checked for dangerous rm operations: the shell may read it differently than it was parsed.";
  assert.deepEqual(readSafetyPrompt(LONG_COMMAND.replace(PARSE_WARNING_TEXT, () => older)), { ...UNREAD_COMMAND, warning: older });
});

test("HEY-471: a block that only quotes the parse warning, after other words, is not declined", () => {
  assert.equal(readSafetyPrompt(LONG_COMMAND.replace("│ Claude Code", "│ The log said: Claude Code"))?.kind, "unrecognised");
});

test("HEY-471: the message for a long command's parse warning carries both pieces of advice, on one line", () => {
  const message = declineMessage({ command: "", warning: PARSE_WARNING_TEXT });
  assert.match(message, /safety prompt on your last command: /);
  assert.match(message, /rewrite it in plain bash that zsh also reads/);
  assert.ok(message.includes("write them with the Write or Edit tool or in a call of their own, then run the tests in another."));
  assert.ok(!message.includes("\n"));
});

test("HEY-471: another ⚠ line above the notice is a warning, and is not taken out with it", () => {
  const warned = MAIN_RM.replace(" ⚠ Claude Code will", " ⚠ This one writes outside the folder\n ⚠ Claude Code will");
  const prompt = readSafetyPrompt(warned);
  assert.ok(prompt?.kind === "safety" && prompt.warning.endsWith("⚠ This one writes outside the folder"), JSON.stringify(prompt));
});
