/** The command a Bash call ran. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { COMMANDS } from "../growth.test.support.ts";
import type { Request } from "../growth.types.ts";
import { commandName, commandOf } from "./command-name.ts";
import { SEVERAL_COMMANDS, UNPARSED } from "./labels.ts";

const requestWithCommands = (commands: string[]) => ({ commands }) as Request;

test("the first command of a Bash call names it: `gh` and `git` by their first subcommand, a chain by its first command, setup skipped, and what cannot be read is (unparsed)", () => {
  const named = Object.fromEntries(COMMANDS.map((command) => [command, commandName(command)]));
  assert.equal(named["git status"], "git status");
  assert.equal(named["gh issue view 12 --json title"], "gh issue");
  assert.equal(named["gh pr list --state open"], "gh pr");
  assert.equal(named["grep -rn foo src | head -20"], "grep");
  assert.equal(commandName("ls && rm x"), "ls");
  assert.equal(named["cd /tmp/x && git log -3"], "git log");
  assert.equal(named["S=/tmp/y; sed -n '1,5p' f"], "sed");
  assert.equal(named["echo \"unclosed"], UNPARSED);
  assert.deepEqual([commandName("git -C /w log"), commandName("gh -R a/b pr view 3"), commandName("/usr/bin/git diff"), commandName("FOO=1 pnpm run lint"), commandName("(pnpm install 2>&1 | tail)")], ["git log", "gh pr", "git diff", "pnpm run", "pnpm install"]);
  assert.deepEqual([commandName("node -e 'x'"), commandName("node src/a.mjs"), commandName("cd /x"), commandName(""), commandName("$(foo)")], ["node -e", "node a.mjs", "cd", UNPARSED, UNPARSED]);
  assert.equal(commandName("grep -n 'a|b' f"), "grep");
  assert.equal(commandName("git commit -m \"a; b\""), "git commit");
});

test("parallel Bash calls of different commands are `(several commands)`, and the same command twice is that command", () => {
  assert.equal(commandOf(requestWithCommands(["git status", "gh pr list"])), SEVERAL_COMMANDS);
  assert.equal(commandOf(requestWithCommands(["git status", "git status -s"])), "git status");
  assert.equal(commandOf(requestWithCommands([])), UNPARSED);
});
