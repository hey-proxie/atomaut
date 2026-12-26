// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- bash splits fixed strings; nothing else starts
/** THE CONTRACT of `shellWords`: a person pastes a printed command into a shell, so the stand-in splits it as bash does. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { singleQuoted } from "../lib/text/single-quoted.ts";
import { shellWords } from "./shell-words.test.support.ts";

/** The byte that ends each command's words in the output of `printf '\1'`. */
const RECORD_END = "\u{1}";

const COMMANDS = [
  "atomaut plugin install telegram --replace --set 'tokenFile=~/.config/agent-org/telegram-token' --confirm",
  "atomaut plugin install slack --set 'run=<your instruction, naming {prs} and {dir}>' --confirm",
  `atomaut plugin install x --set ${singleQuoted("a=it's $HOME `here` \"and\" \\ there")} --set ${singleQuoted("b=")}`,
  "  two   spaces  ",
];

/** The words bash makes of each of `commands`, from one shell. */
function bashWords(commands: readonly string[]): string[][] {
  const script = commands.map((command) => String.raw`printf '%s\0' ${command}; printf '\1'`).join("\n");
  const { status, stdout, stderr } = spawnSync("bash", ["-c", script], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
  return stdout.split(RECORD_END).slice(0, -1).map((words) => words.split("\0").slice(0, -1));
}

test("the stand-in splits a printed command as bash does", () => {
  assert.deepEqual(COMMANDS.map(shellWords), bashWords(COMMANDS));
});

test("the stand-in refuses what a shell would expand or end the command at", () => {
  for (const command of ["a $HOME", "a; b", "a \"b\""]) assert.throws(() => shellWords(command), /would not take this as written/, command);
});
