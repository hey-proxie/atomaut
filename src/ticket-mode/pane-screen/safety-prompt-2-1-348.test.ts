// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every input is an injected fake or a temporary file; no `gh` call is made
/**
 * HEY-139: the dangerous-rm prompt as Claude Code 2.1.348 draws it, from two captured panes. A background subagent's heading carries a key hint, which hid its box from the reader; a command
 * with a blank line in it lost its warning; and a dialog the reader cannot parse is still read by the warning's fixed text.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readDialogLines } from "../../sessions/pane-dialog-read.ts";
import { declineMessage, readSafetyPrompt } from "./safety-prompt.ts";
import { paneFixture } from "../fixtures/pane/pane-fixtures.ts";
import { ASK_USER } from "./safety-prompt-fixture.ts";

const MAIN = paneFixture("safety-rm-2-1-348");
const SUBAGENT = paneFixture("safety-rm-2-1-348-subagent");

const WARNING_HEAD = 'Dangerous rm operation on possibly-empty variable path: "$R/$v/node_modules"';
const MAIN_PROMPT = { kind: "safety", command: 'rm -rf "$R/$v/node_modules"', firstLine: "Do you want to proceed?",
  warning: `${WARNING_HEAD} in \`rm -rf "$R/$v/node_modules"\` (rewrite it as "\${R:?}/\${v:?}/node_modules" or use a literal path)` };

/** The safety prompt `pane` shows. */
function safetyOn(pane: string) {
  const read = readSafetyPrompt(pane);
  assert.ok(read?.kind === "safety", `read as ${read?.kind ?? "no dialog"}`);
  return read;
}

/** A copy of `pane` with no selector and no numbers, which the dialog reader takes for prose. */
const unmarked = (pane: string): string => pane.replace(" ❯ 1. Yes", " Yes").replace("   2. No", " No");

/** A narrow pane's copy of `pane`: its key hint wrapped onto a second line, which the dialog reader takes for output below the menu. */
const wrappedFooter = (pane: string): string => pane.replace(" · esc to cancel", " · esc to\n cancel");

test("HEY-139: the main agent's dangerous-rm prompt on 2.1.348 is a safety prompt, with its command and its warning", () => {
  assert.deepEqual(readSafetyPrompt(MAIN), MAIN_PROMPT);
});

test("HEY-139: a background subagent's prompt, whose heading carries a key hint, is a safety prompt with the subagent, the command and the warning", () => {
  const read = safetyOn(SUBAGENT);
  assert.equal(read.agent, "general-purpose");
  assert.ok(read.command.startsWith("R=/tmp/scratch/review; W=/tmp/scratch/w; for v in base new; do [ -L"), read.command);
  assert.ok(read.warning.startsWith(`${WARNING_HEAD} in \`rm "$R/$v/node_modules"\``), read.warning);
});

test("HEY-139: a command with a blank line in it is quoted whole, and the warning is still the warning, so the advice is to guard the path", () => {
  const pane = MAIN.replace('\n rm -rf "$R/$v/node_modules"\n', '\n echo start\n\n rm -rf "$R/$v/node_modules"\n');
  const read = safetyOn(pane);
  assert.deepEqual(read, { ...MAIN_PROMPT, command: 'echo start rm -rf "$R/$v/node_modules"' });
  assert.match(declineMessage(read), /Guard variable paths with \$\{VAR:\?\}/);
});

test("HEY-139: a prompt the dialog reader cannot parse is read by the warning's text, with the command under the heading", () => {
  const pane = unmarked(MAIN);
  assert.equal(readDialogLines(pane), null, "the dialog reader sees no dialog here");
  assert.deepEqual(readSafetyPrompt(pane), MAIN_PROMPT);
  const subagent = safetyOn(unmarked(SUBAGENT));
  assert.deepEqual([subagent.agent, subagent.command.startsWith("R=/tmp/scratch/review;")], ["general-purpose", true]);
});

test("HEY-139: a prompt whose heading has scrolled off the pane is read by the warning's text, with no command to name", () => {
  const scrolled = SUBAGENT.slice(SUBAGENT.indexOf(" │  W=/tmp/scratch/w;"));
  const read = safetyOn(scrolled);
  assert.deepEqual([read.command, read.agent], ["", undefined]);
  assert.ok(read.warning.startsWith(WARNING_HEAD), read.warning);
});

test("HEY-139: the unresolvable-target warning of an rm is read by its text too", () => {
  const pane = [" │ Dangerous rm operation on statically-unresolvable target:", " │ /tmp/scratch/cap/*", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " tab to amend · esc to", " cancel"].join("\n");
  assert.equal(safetyOn(pane).warning, "Dangerous rm operation on statically-unresolvable target: /tmp/scratch/cap/*");
});

test("HEY-139: output that only quotes the warning is not a prompt", () => {
  const quoted = `● The log says:\n  ${WARNING_HEAD}\n\n● I guarded it.`;
  assert.equal(readSafetyPrompt(quoted), null, "no question, no No choice");
  assert.equal(readSafetyPrompt(`${quoted}\n  Do you want to see the log?\n`), null, "a question and no No choice");
  assert.equal(readSafetyPrompt(`${MAIN}\n● That is the pane the board saw.\n  It was declined.\n  The path is guarded now.\n  Done.`), null, "a whole quoted prompt with output after it");
  assert.equal(readSafetyPrompt(`${MAIN}\n\n${ASK_USER}`)?.kind, "unrecognised", "a whole quoted prompt above a question menu: the menu is what waits");
});

const QUOTED = "● The pane showed:\n\n  Dangerous rm operation on possibly-empty variable path\n  Do you want to proceed?\n  ❯ 1. Yes\n    2. No";
const HINT = "Enter to select · ↑/↓ to navigate · Esc to cancel";

test("HEY-139: a question menu that mentions the warning is left for a person", () => {
  const asked = ['The last command was refused with "Dangerous rm operation on possibly-empty variable path".', "", "Do you want to rewrite it with a guard?", "",
    "❯ 1. Yes", "     Guard the path", "  2. No", "     Delete it by hand", "  3. Type something.", "", HINT].join("\n");
  assert.equal(readSafetyPrompt(asked)?.kind, "unrecognised", "its own question");
  assert.equal(readSafetyPrompt(asked.replace("Do you want to rewrite it with a guard?", "Do you want to proceed?"))?.kind, "unrecognised", "the same question a prompt asks");
  const warnedAlone = asked.replace(/^The last command .*$/m, "Dangerous rm operation on possibly-empty variable path").replace("Do you want to rewrite it with a guard?", "Do you want to proceed?");
  assert.equal(readSafetyPrompt(warnedAlone)?.kind, "unrecognised", "the warning on its own line above the question, with a third option under No");
  const quotedAbove = `${QUOTED}\n\n────────────────────\nHow should I fix it?\n\n❯ 1. Guard the path\n  2. No, leave it\n  3. Type something.\n\n${HINT}`;
  assert.equal(readSafetyPrompt(quotedAbove)?.kind, "unrecognised", "a quoted prompt above it");
});

test("HEY-139: a quoted prompt at the end of the output, over an input box or more prose, is not a prompt", () => {
  assert.equal(readSafetyPrompt(QUOTED)?.kind, "unrecognised", "no key hint under its choices");
  assert.equal(readSafetyPrompt(`${QUOTED}\n● I guarded the path.`), null, "a line of output under it");
  assert.equal(readSafetyPrompt(`${QUOTED}\n  esc to cancel\n────────\n❯\n────────`), null, "an input box under it");
  assert.equal(readSafetyPrompt("The warning was:\n\nDangerous rm operation on possibly-empty variable path\n\nDo you want to know more?\nNo, the path was never empty."), null, "prose");
});

test("HEY-139: an edit whose diff has a blank line names its file, not the diff", () => {
  const rule = "╌╌╌╌╌╌╌╌╌╌";
  const pane = [" Edit file", " src/app.ts", rule, " 1 -const a = 1;", "", " 2 +const a = 2;", rule, "", " Do you want to make this edit to app.ts?", " ❯ 1. Yes", "   2. No"].join("\n");
  assert.equal(safetyOn(pane).command, "src/app.ts");
});

test("HEY-427: the dialog reader accepts a key hint wrapped onto a second line, so its choices can be picked", () => {
  for (const pane of [wrappedFooter(MAIN), wrappedFooter(SUBAGENT)]) assert.deepEqual(readDialogLines(pane)?.dialog.choices, ["Yes", "No"]);
});
