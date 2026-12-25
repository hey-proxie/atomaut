// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every case is refused before the command reaches GitHub: no gh runs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const COMMAND = fileURLToPath(new URL("./stack-live-check-command.ts", import.meta.url));

/**
 * Runs the command with `arguments_` and a PATH with no gh on it, so a call that got past the checks would fail by name.
 * @param arguments_ the arguments of the command
 */
const run = (...arguments_: string[]) => spawnSync(process.execPath, [COMMAND, ...arguments_], { encoding: "utf8", env: { ...process.env, PATH: "/nonexistent" } });

test("a flag the command does not read is refused with the usage, exit 2, and nothing is asked of GitHub", () => {
  for (const arguments_ of [["--bogus"], ["--repo=a/b"], ["--", "--repo", "a/b"]]) assertRefused(arguments_, /atomaut ticket:stack-live-check \[--repo <owner\/repo>\]: \S+ is not a flag this command reads/);
});

test("a repository that is not owner/repo is refused, exit 2, and nothing is asked of GitHub", () => {
  for (const arguments_ of [["--repo", "agent-org"], ["--repo"], ["--repo", "a/b/c"]]) assertRefused(arguments_, /--repo .* is not owner\/repo/);
});

/**
 * Asserts that the command refuses `arguments_` with exit 2 and a message that matches `message`.
 * @param arguments_ the arguments the command is run with
 * @param message the pattern its stderr must match
 */
function assertRefused(arguments_: string[], message: RegExp): void {
  const ran = run(...arguments_);
  assert.equal(ran.status, 2, arguments_.join(" "));
  assert.match(ran.stderr, message, arguments_.join(" "));
}
