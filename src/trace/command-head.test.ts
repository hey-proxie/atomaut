// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is a string handed to `commandHead`; nothing is run
import assert from "node:assert/strict";
import { test } from "node:test";
import { commandHead, MAX_WORD_LENGTH } from "./command-head.ts";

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
    ["npx tsc", "npm test", "eslint"]);
});

test("an argument that may be a body or a login ends the head: quoted text, a `=` value, a redirection, a URL with a login", () => {
  assert.deepEqual(heads(['gh issue "a long body" 1', "gh api --field=token=abc123", "npm test 2>&1", "git clone https://me:ghp_abc123@github.com/o/r"]),
    ["gh issue", "gh api", "npm test", "git clone"]);
});

test("of a program its subcommand does not name, only the name is kept: no token or password given to it is stored", () => {
  assert.deepEqual(heads(["echo ghp_abc123 > f", "curl -u admin:hunter2 https://x.test", "mysql -pS3cretPw db", "sshpass -p hunter2 ssh host", "mycli --password hunter2", "echo sk-ant-api03-AAAA"]),
    ["echo", "curl", "mysql", "sshpass", "mycli", "echo"]);
});

test("a command substitution in an assignment leaks none of its words, and is read when the value starts with it", () => {
  assert.equal(commandHead("TOKEN=$(printf %s abc123) gh pr list"), "printf");
  assert.equal(commandHead("LIST=(abc 123) && npm test"), "npm test");
  assert.equal(commandHead("S=$(date +%s); npm test"), "npm test");
  assert.equal(commandHead("out=$(pnpm run lint 2>&1); echo $out"), "pnpm run lint");
});

test("a line with no command to read has an empty head", () => {
  assert.deepEqual(heads(["", "cd /x", "echo 'left open"]), ["", "", ""]);
});

test("each word is capped", () => {
  const script = "ab:".repeat(60);
  assert.equal(commandHead(`npm run ${script}`), `npm run ${script.slice(0, MAX_WORD_LENGTH)}`);
});

test("a check behind another command is the head, the first check of several", () => {
  assert.deepEqual(heads(["git add -A && pnpm run check:changed", "sed -i s/a/b/ x.ts; npm test 2>&1 | head", "git status && pnpm run lint && pnpm test", "git status && ls"]),
    ["pnpm run check:changed", "npm test", "pnpm run lint", "git status"]);
});

test("a heredoc's lines and a quoted body are text, not a check", () => {
  assert.deepEqual(heads(["cat > notes.md <<'EOF'\npnpm test\nEOF", 'git commit -m "x\npnpm test\n"', "grep -c a <<< x && pnpm test"]),
    ["cat", "git commit -m", "pnpm test"]);
});

test("a check after a heredoc is read, and no line inside one is", () => {
  assert.deepEqual(heads(["python3 - <<'EOF'\nx = 1\nEOF\npnpm run typecheck && pnpm test", "cat<<EOF > notes\npnpm run lint\nEOF", "cat <<-END\n\tpnpm test\n\tEND\nnpm run lint"]),
    ["pnpm run typecheck", "cat", "npm run lint"]);
  assert.equal(commandHead('git commit -m "$(cat <<\'EOF\'\nfix: the 5" bar\npnpm test\nEOF\n)"'), "git commit -m");
  assert.equal(commandHead('git commit -m "$(cat <<\'EOF\'\nfix: the 5" bar\nEOF\n)" && pnpm test'), "pnpm test");
});

test("a trailing comment is no command, and its apostrophe hides none", () => {
  assert.deepEqual(heads(["pnpm run check:changed 2>&1 # it's slow", "git add -A && pnpm run check:changed # don't skip", "ls # x; pnpm test", "git status # then && pnpm run lint"]),
    ["pnpm run check:changed", "pnpm run check:changed", "ls", "git status"]);
  assert.equal(commandHead('echo "# not a comment" && pnpm test'), "pnpm test");
});

test("a runner's flags, the shell's keywords and an attached redirection do not hide a check", () => {
  assert.deepEqual(heads(["npm run -s typecheck", "pnpm -s run check:changed", "pnpm -w run lint", "pnpm --dir ui test", "npx --no-install tsc", "pnpm run check:changed>/tmp/o"]),
    ["npm run typecheck", "pnpm run check:changed", "pnpm run lint", "pnpm test", "npx tsc", "pnpm run check:changed"]);
  assert.deepEqual(heads(["if true; then pnpm test; fi", "{ pnpm test; }", "if ! npm run lint; then echo no; fi", "nohup ionice -c 3 pnpm test"]),
    ["pnpm test", "pnpm test", "npm run lint", "pnpm test"]);
});

/** A made-up token in GitHub's shape, built so no file holds one. */
const TOKEN = `ghp_${"a1B2".repeat(9)}`;

test("no head holds the token a command carries, wherever it stands", () => {
  const commands = [
    `node deploy.mjs ${TOKEN}`, `npx some-cli ${TOKEN}`, `pnpm some-bin ${TOKEN}`, `pnpm test ${TOKEN}`, `npm run deploy ${TOKEN}`, `eslint ${TOKEN}`, `git push ${TOKEN}`, `gh auth ${TOKEN}`,
    `GH_TOKEN=${TOKEN} gh api user`, `export GH_TOKEN=${TOKEN} && gh pr list`, `curl -H "Authorization: Bearer ${TOKEN}" https://x.test`, `echo ${TOKEN} | gh auth login --with-token`, TOKEN,
  ];
  assert.deepEqual(heads(commands), ["node", "npx some-cli", "pnpm some-bin", "pnpm test", "npm run deploy", "eslint", "git push", "gh auth", "gh api user", "gh pr list", "curl", "echo", ""]);
});
