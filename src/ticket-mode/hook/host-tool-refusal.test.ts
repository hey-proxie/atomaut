// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; nothing here starts a process, so nothing reaches gh, git or the network
import { test } from "node:test";
import assert from "node:assert/strict";
import { toolVerdict } from "../hook.ts";

const code = (command: string) => toolVerdict("Bash", { command }).code;

test("a run may not run `tool:check --fix`, which writes the host's gh wrapper (HEY-400)", () => {
  for (const command of ["atomaut tool:check --fix", "node src/bin.ts tool:check --fix", "node src/install/host-tool-cli.ts --fix"]) assert.equal(code(command), 2, command);
});

test("a run may still run `tool:check` alone (HEY-400)", () => {
  for (const command of ["atomaut tool:check", "atomaut tool:check; npm run lint -- --fix", "npx eslint src/install/host-tool-cli.ts --fix", "rg -- 'host-tool-cli.ts --fix' docs"]) assert.equal(code(command), 0, command);
});

test("a run may not run `doctor --fix`, which runs `tool:check --fix` for a failing row, and may preview it (HEY-400)", () => {
  assert.deepEqual(["atomaut doctor --fix", "node src/bin.ts doctor --fix", "atomaut doctor --fix --dry-run", "atomaut doctor"].map(code), [2, 2, 0, 0]);
});
