// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; nothing is run
/** HEY-28: the doctor's new rows are what a run reads instead of the board's figures, and the board's key stays the person's (A11-250). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardKeyPath } from "../remote-access/board-key.ts";
import { toolVerdict } from "../hook.ts";

const KEY_FILE = boardKeyPath("/home/someone/.local/state/atomaut");
/** The board's own verifier run, which the hook holds as a writer run. */
const VERIFIER = { writer: true };

/** Asserts that a verifier run's `command` is refused because it names the key. */
function assertRefusedForTheKey(command: string): void {
  const verdict = toolVerdict("Bash", { command }, VERIFIER);
  assert.equal(verdict.code, 2, command);
  assert.match(verdict.say.join("\n"), /the board's key \(board\.key\) is the person's/, command);
}

test("a verifier run that names the board's key file in a command is refused, and reads the doctor freely", () => {
  assertRefusedForTheKey(`cat ${KEY_FILE}`);
  assertRefusedForTheKey(`curl -H "x-ticket-token: $(cat ${KEY_FILE})" http://127.0.0.1:4747/api/health`);
  assert.equal(toolVerdict("Read", { file_path: KEY_FILE }, VERIFIER).code, 2);
  assert.equal(toolVerdict("Bash", { command: "atomaut doctor" }, VERIFIER).code, 0);
});
