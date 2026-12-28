/** What the pane reader takes for a menu waiting for a choice, and what it does not: the board reads every run's pane with it. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { readDialog } from "./pane-dialog-read.ts";

/** The escape that starts a terminal colour code. */
const ESC = "\u{1B}";

/** The chairman's quoted question and three choices (a11ign/a11ign#4437, comment 6078759093), drawn the way Codex draws a selection: `› 1.` on the selected line and its key hint under. */
const REVIEWER_LAB_45 = [
  "",
  "  Background server has incompatible feature settings.",
  "  This session requires api_key_model_discovery to be disabled",
  "",
  "› 1. Run without daemon this time",
  "  2. Restart the shared daemon",
  "  3. Cancel",
  "",
  "  Press enter to confirm or esc to go back",
].join("\n");
const REVIEWER_QUESTION = "Background server has incompatible feature settings. This session requires api_key_model_discovery to be disabled";

const CLAUDE_PERMISSION = [
  "● Bash(rm -rf build)",
  "╭──────────────────────────────────────────────╮",
  "│ Bash command                                 │",
  "│                                              │",
  "│ Do you want to proceed?                      │",
  "│ ❯ 1. Yes                                     │",
  "│   2. Yes, and don't ask again for rm commands │",
  "│   3. No, and tell Claude what to do differently (esc) │",
  "╰──────────────────────────────────────────────╯",
].join("\n");

const CODEX_IDLE = "OpenAI Codex (v0.157.0)\n\n  Done: the change is in.\n\n› Ask Codex to do anything\n\n  ? for shortcuts";
const CLAUDE_IDLE = "● The change is in.\n\n╭────────────────────────────────╮\n│ > Try \"fix lint errors\"        │\n╰────────────────────────────────╯\n  ? for shortcuts";
const ORDINARY_LIST_THEN_PROMPT = "Here is the plan:\n\n  1. Install the package\n  2. Configure the daemon\n  3. Restart the reviewer\n\n› Ask Codex to do anything\n\n  ? for shortcuts";
const CODE_BLOCK = "Steps to reproduce:\n\n```\n1. Start the shared daemon\n2. Start a reviewer\n3. Read the pane\n```\n\nThat is all of it.";
const LIST_LAST_NO_SIGNATURE = "The three causes, in order:\n  1. The CLI is older than the daemon\n  2. The daemon updated itself\n  3. Feature defaults differ";
const WORKING = "Running the suite\n  1. parse passed\n  2. render passed\n\n• Working (12s • esc to interrupt)\n\n  gpt-5 high · 83% context left";
const WORKING_LAST = "Running the suite\n  1. parse passed\n  2. render passed\n  esc to interrupt";
const ANSWERED = `${REVIEWER_LAB_45}\n\n• Running without the daemon\n\n› Ask Codex to do anything\n\n  ? for shortcuts`;

test("(1) the reviewer-lab-45 dialog is detected, its question line is the chairman's quote and its three choices are the ones he named", () => {
  const dialog = readDialog(REVIEWER_LAB_45);
  assert.deepEqual(dialog, { question: REVIEWER_QUESTION, choices: ["Run without daemon this time", "Restart the shared daemon", "Cancel"] });
});

test("(1b) the same menu in the other shapes the org's TUIs draw: Claude's framed permission box, a hint with no selector, a selector with no numbers, colour codes", () => {
  assert.deepEqual(readDialog(CLAUDE_PERMISSION), { question: "Do you want to proceed?", choices: ["Yes", "Yes, and don't ask again for rm commands", "No, and tell Claude what to do differently (esc)"] });
  assert.deepEqual(readDialog("Update available! 0.162.1 -> 0.163.0\n\n  1. Update now\n  2. Skip\n\n  Press enter to continue"),
    { question: "Update available! 0.162.1 -> 0.163.0", choices: ["Update now", "Skip"] });
  assert.deepEqual(readDialog("Select a model\n\n❯ gpt-5-codex\n  gpt-5\n  o3\n\n  ↑/↓ to navigate · Enter to select"), { question: "Select a model", choices: ["gpt-5-codex", "gpt-5", "o3"] });
  assert.deepEqual(readDialog(`${ESC}[1mBackground server has incompatible feature settings.${ESC}[0m\n\n${ESC}[36m› 1. Run without daemon this time${ESC}[0m\n  2. Cancel\n`),
    { question: "Background server has incompatible feature settings.", choices: ["Run without daemon this time", "Cancel"] });
  assert.deepEqual(readDialog("Trust this folder?\n› 1. Yes, continue\n    and remember the choice\n  2. No, exit\n"),
    { question: "Trust this folder?", choices: ["Yes, continue and remember the choice", "No, exit"] }, "a wrapped option is one choice, not two");
});

test("(2) NEGATIVE CONTROLS: an idle prompt, a numbered list in ordinary output, a code block, a working pane and an answered dialog are none of them dialogs", () => {
  const controls = {
    "an idle Codex prompt": CODEX_IDLE,
    "an idle Claude prompt box": CLAUDE_IDLE,
    "a numbered list above the idle prompt": ORDINARY_LIST_THEN_PROMPT,
    "a numbered list inside a code block": CODE_BLOCK,
    "a numbered list as the last output, no selector and no hint": LIST_LAST_NO_SIGNATURE,
    "a pane mid-output, working, with a numbered list above the spinner": WORKING,
    "a numbered list whose last line is the working hint `esc to interrupt`": WORKING_LAST,
    "a dialog the output has moved past": ANSWERED,
    "an empty pane": "",
    "only blank lines": "\n\n   \n",
  };
  for (const [name, text] of Object.entries(controls)) assert.equal(readDialog(text), null, `${name} must not read as a dialog`);
  assert.equal(readDialog(null), null, "a pane that could not be read shows no dialog");
});

test("(2b) the controls are the right distance from the positive: take the signature away and the same list is not a dialog; put it back and it is", () => {
  const withoutSignature = "Background server has incompatible feature settings.\n\n  1. Run without daemon this time\n  2. Restart the shared daemon\n  3. Cancel\n";
  assert.equal(readDialog(withoutSignature), null);
  assert.notEqual(readDialog(`${withoutSignature}\n  Press enter to confirm or esc to go back`), null, "a key hint under it makes it a menu");
  assert.notEqual(readDialog(withoutSignature.replace("  1. Run", "› 1. Run")), null, "a selector on one option makes it a menu");
  assert.equal(readDialog("Which one?\n  1. Run without daemon this time\n› 3. Cancel"), null, "a list that does not count up from 1 is not read");
  assert.equal(readDialog("Which one?\n  2. Run without daemon this time\n› 3. Cancel"), null, "nor is the tail of a list that began above");
  assert.equal(readDialog("Which one?\n  1. Run without daemon this time\n  1. Restart the shared daemon\n› 3. Cancel"), null, "nor is a list that repeats a number to make up the count");
  assert.notEqual(readDialog("Which one?\n  1. Run without daemon this time\n› 2. Cancel"), null, "...and the same list counted properly is");
  assert.equal(readDialog("What now?\n› 1. Only option"), null, "one option is not a choice");
});

test("(2c) a dialog scrolled above ordinary output is not live, however much it looks like one", () => {
  assert.equal(readDialog(`${REVIEWER_LAB_45}\n\nThe reviewer is now running without the daemon.`), null);
  assert.notEqual(readDialog(`Earlier output\n${REVIEWER_LAB_45}`), null, "output ABOVE it is the ordinary case");
});

test("HEY-427: a menu whose key hint wrapped is a dialog, and output that ends in similar words is not", () => {
  assert.deepEqual(readDialog("Run it?\n\n  1. Yes\n  2. No\n\n  tab to amend · esc to\n  cancel")?.choices, ["Yes", "No"]);
  const list = "The steps:\n\n  1. Install\n  2. Restart\n\n";
  const controls = {
    "a working pane's interrupt hint over two lines": `${list}  press esc to\n  interrupt`,
    "prose that offers Esc but does not start as a hint": `${list}  Then you can use esc to\n  cancel`,
    "a hint's words under an input box": `${list}❯ esc to\n  cancel`,
    "a hint's words that end in a line of output": `${list}  esc to\n● cancel`,
    "a hint wrapped into four lines": `${list}  esc\n  to\n  can\n  cel`,
  };
  for (const [name, text] of Object.entries(controls)) assert.equal(readDialog(text), null, `${name} must not read as a dialog`);
});
