import assert from "node:assert/strict";
import { test } from "node:test";
import { commandHead, MAX_HEAD_LENGTH, MAX_WORD_LENGTH } from "./command-head.ts";

const heads = (commands: string[]) => commands.map(commandHead);

test("commandHead drops `cd`, `VAR=` and `timeout 600`, and keeps 3 words", () => {
  assert.equal(commandHead("cd /x && CI=1 timeout 600 pnpm run check:changed -- --plan 2>&1 | tail"), "pnpm run check:changed");
});

test("setup before the command is skipped, on its own line, in a subshell or as a comment", () => {
  assert.deepEqual(heads(["export A=1; set -e\npushd ui\nnpm test", "(cd ui && pnpm test)", "S=/tmp/x; npm run lint", "# don't skip the types\nnpm run typecheck"]),
    ["npm test", "pnpm test", "npm run lint", "npm run typecheck"]);
});

test("the wrappers and their flags are dropped, and the program is named by its file", () => {
  assert.deepEqual(heads(["time nice -n 15 env -u CI A=1 npx tsc --noEmit", "timeout -k 5 600 npm test", "./node_modules/.bin/eslint src"]),
    ["npx tsc --noEmit", "npm test", "eslint src"]);
});

test("an argument that may be a secret or a body ends the head: quoted text, a `=` value, a redirection, a URL with a login", () => {
  assert.deepEqual(heads(['curl -H "Authorization: Bearer abc123" https://x.test', "gh api --field=token=abc123", "npm test 2>&1", "git clone https://me:ghp_abc123@github.com/o/r"]),
    ["curl -H", "gh api", "npm test", "git clone"]);
});

test("a command substitution in an assignment leaks none of its words", () => {
  assert.equal(commandHead("TOKEN=$(printf %s abc123) gh pr list"), "");
  assert.equal(commandHead("S=$(date +%s); npm test"), "npm test");
});

test("a line with no command to read has an empty head", () => {
  assert.deepEqual(heads(["", "cd /x", "echo 'left open"]), ["", "", ""]);
});

test("each word is capped, and so is the whole head", () => {
  const long = "a".repeat(200);
  assert.equal(commandHead(`node ${long}`), `node ${"a".repeat(MAX_WORD_LENGTH)}`);
  assert.equal(commandHead(`${long} ${long} ${long}`).length, MAX_HEAD_LENGTH);
});

test("a check behind another command is the head, the first check of several", () => {
  assert.deepEqual(heads(["git add -A && pnpm run check:changed", "sed -i s/a/b/ x.ts; npm test 2>&1 | head", "git status && pnpm run lint && pnpm test", "git status && ls"]),
    ["pnpm run check:changed", "npm test", "pnpm run lint", "git status"]);
});

test("a heredoc's lines and a quoted body are text, not a check", () => {
  assert.deepEqual(heads(["cat > notes.md <<'EOF'\npnpm test\nEOF", 'git commit -m "x\npnpm test\n"', "grep -c a <<< x && pnpm test"]),
    ["cat", "git commit -m", "pnpm test"]);
});
