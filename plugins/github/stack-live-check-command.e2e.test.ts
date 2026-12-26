// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every case is refused before the command reaches GitHub: no gh runs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const COMMAND = fileURLToPath(new URL("./stack-live-check-command.ts", import.meta.url));

/** Runs the command with `commandArguments` and a PATH with no gh on it, so a call that got past the checks would fail by name. */
const run = (...commandArguments: string[]) => spawnSync(process.execPath, [COMMAND, ...commandArguments], { encoding: "utf8", env: { ...process.env, PATH: "/nonexistent" } });

test("the command run as a program refuses a flag it does not read: exit 2, its usage on stderr", () => {
  const ran = run("--bogus");
  assert.equal(ran.status, 2);
  assert.match(ran.stderr, /atomaut ticket:stack-live-check \[--repo <owner\/repo>\]: --bogus is not a flag this command reads/);
});
