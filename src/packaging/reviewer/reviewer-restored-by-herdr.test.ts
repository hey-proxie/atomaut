/**
 * Pins the teardown of a restored reviewer workspace: one whose label is an instance's and that is not in the registry is ended when its pull request's own repository closes or merges it, and left when open or unreadable.
 * Every clock and listing is injected; the ones the tick would start are answered in this process.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { PROMPT_SCREENS, promptOnScreen } from "../../wake/org-health-tick-readings.ts";
/** The wording the row quotes for Codex's picker. NOT a capture (see `PROMPT_SCREENS`): the panes were closed unread. */
const CODEX_PICKER = "Choose working directory to resume this session\n\n  > 1. Use session directory (/home/agent/reviews/reviewer-agent-org-36)\n    2. Use current directory (/home/agent)\n\n  Press enter to continue";
const CLAUDE_TRUST = "Do you trust the files in this folder?\n\n  /home/agent/reviews/reviewer-36\n\n  > 1. Yes, proceed\n    2. No, exit";
/** The screen a healthy idle pane shows, as `herdr --session org pane read w16G:p1 --source visible` returns it. */
const HEALTHY_IDLE = "› Ask Codex to do anything\n\n  GPT-5.6-Luna medium · ~/reviews/reviewer-agent-org-149 · Review agent-org#149\n  ? for shortcuts      ⚠ 1 warning · f2 to view";

test("#3458 a prompt is named by its heading AND a choice: the two stalls are raised, an idle pane and a `git status` that says `working directory clean` are not", () => {
  assert.equal(promptOnScreen(CODEX_PICKER), "Codex's working-directory picker");
  assert.equal(promptOnScreen(CLAUDE_TRUST), "a trust prompt");
  assert.equal(promptOnScreen(HEALTHY_IDLE), null, "a pane that reads as idle with no prompt is not raised");
  assert.equal(promptOnScreen("On branch main\nnothing to commit, working directory clean"), null, "one phrase alone is not a prompt");
  assert.equal(PROMPT_SCREENS.length, 2, "the two named cases; a third is a deliberate addition");
});
