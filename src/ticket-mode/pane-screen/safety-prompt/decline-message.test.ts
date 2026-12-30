import assert from "node:assert/strict";
import { test } from "node:test";

import { declineMessage } from "./decline-message.ts";

const RM_COMMAND = 'S=/tmp/scratch/cap; cd "$S/x" && rm -rf *';
const RM_WARNING = "Dangerous rm operation on statically-unresolvable target: /tmp/scratch/cap/*";

test("A11-174: the message names the command and the warning, and says to guard variable paths for the empty-variable warning", () => {
  const message = declineMessage({ command: "rm -f $SC/*.done", warning: "Dangerous rm operation on possibly-empty variable path" });
  assert.equal(message, 'The board answered No to a Claude Code safety prompt on your command `rm -f $SC/*.done`: "Dangerous rm operation on possibly-empty variable path". '
    + 'Nobody answers prompts on an unattended run. Guard variable paths with ${VAR:?}, for example rm -rf "${DIR:?}/x", run it again that way, and carry on.');
});

test("A11-174: any other safety prompt is told to do it another way, with no guard advice, and a prompt with no warning quotes none", () => {
  const message = declineMessage({ command: "src/app.ts", warning: "" });
  assert.equal(message, "The board answered No to a Claude Code safety prompt on your command `src/app.ts`. Nobody answers prompts on an unattended run. Do it another way that raises no prompt, and carry on.");
  assert.ok(!declineMessage({ command: "curl x", warning: "Some other warning" }).includes("${VAR:?}"));
});

test("A11-209: the message for a subagent's prompt names the subagent and the command, quotes the warning, says to name a guarded path and that subagents follow the same rules", () => {
  assert.equal(declineMessage({ command: RM_COMMAND, warning: RM_WARNING, agent: "general-purpose" }),
    `The board answered No to a Claude Code safety prompt on the command \`${RM_COMMAND}\` that your \`general-purpose\` subagent ran: "${RM_WARNING}". Nobody answers prompts on an unattended run. `
    + 'Name an explicit path guarded with ${VAR:?}, for example rm -rf "${S:?}/x", never a bare * after cd, run it again that way, and carry on. '
    + "Subagents follow the same rules on an unattended run: tell your subagent, or run the command yourself, guarded.");
  assert.equal(declineMessage({ command: "", warning: "", agent: "Plan" }),
    "The board answered No to a Claude Code safety prompt on the last command your `Plan` subagent ran. Nobody answers prompts on an unattended run. Do it another way that raises no prompt, and carry on. "
    + "Subagents follow the same rules on an unattended run: tell your subagent, or run the command yourself, guarded.");
});

test("A11-209: the main agent's message gives the explicit-path advice for the unresolvable-target warning, and no word of subagents", () => {
  const message = declineMessage({ command: RM_COMMAND, warning: RM_WARNING });
  assert.ok(message.includes('Name an explicit path guarded with ${VAR:?}, for example rm -rf "${S:?}/x", never a bare * after cd'));
  assert.ok(!message.includes("subagent"));
});
