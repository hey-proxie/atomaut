import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMIT_SUBCOMMANDS, gitSubcommands, pushesOf } from "./git-commands.ts";

const commits = (command: string): string[] => gitSubcommands(command).filter((subcommand) => COMMIT_SUBCOMMANDS.has(subcommand));

/** Commands that only mention a push or a commit: no `git` call is run. */
const MENTIONS = [
  'grep -rn "git push" docs',
  "echo 'git push'",
  "git status # then git push",
  "cat > notes.md <<'EOF'\nrun git push when done\nEOF",
  'gh pr comment 1 --body "then run git push"',
  'gh pr create --title t --body "ran git commit and git push"',
];

test("HEY-197: a command that only mentions a push or a commit runs no git push and no commit", () => {
  for (const command of MENTIONS) {
    assert.ok(!gitSubcommands(command).includes("push"), `${command}: no push`);
    assert.deepEqual(commits(command), [], `${command}: no commit`);
  }
});

test("HEY-197: a commit message that says push is a commit and not a push", () => {
  for (const command of ['git commit -m "fix: hold git push"', "git commit -m \"$(cat <<'EOF'\nfix: hold git push\nEOF\n)\""]) {
    assert.ok(gitSubcommands(command).includes("commit"), `${command}: commit`);
    assert.ok(!gitSubcommands(command).includes("push"), `${command}: no push`);
  }
});

test("HEY-197: every form the shell runs as a push is still a push", () => {
  const pushes = [
    "git push", "git -C /w push", "bash -c 'git push'", 'bash -o pipefail -c "git push"', "eval 'git push'", 'out="$(git push 2>&1)"',
    "bash <<EOF\ngit push\nEOF", "cat <<EOF | bash\ngit push\nEOF", '"git" push', "'git' push", 'g"i"t push', 'git "push"', "/usr/bin/git push", "cd a && git push", "xargs git push",
  ];
  for (const command of pushes) assert.ok(gitSubcommands(command).includes("push"), command);
  assert.ok(gitSubcommands("git commit -m x && git push origin b").includes("commit"));
});

test("HEY-197: a heredoc written to a script file is text, and one piped to a shell is a script", () => {
  assert.deepEqual(gitSubcommands("cat <<EOF > run.sh\ngit push\nEOF"), []);
  assert.deepEqual(gitSubcommands("cat <<EOF | bash\ngit push\nEOF"), ["push"]);
});

test("HEY-197: an apostrophe in a comment hides no command after it, and a # in quotes is not a comment", () => {
  assert.deepEqual(gitSubcommands("# it's done\ngit push origin b\necho 'ok'"), ["push"]);
  assert.deepEqual(gitSubcommands("git commit -m x # don't\ngit push origin b\necho 'ok'"), ["commit", "push"]);
  assert.deepEqual(gitSubcommands('echo "a # b"; git push'), ["push"]);
  assert.equal(pushesOf("# it's done\ngit push origin b\necho 'ok'", undefined).length, 1);
});

test("HEY-197: a here-string handed to a shell is a script, and a path ending in sh is no shell", () => {
  for (const command of ['bash <<< "git push origin b"', "bash <<< 'git push origin b'", "sh <<<'git push'"]) assert.deepEqual(gitSubcommands(command), ["push"], command);
  assert.deepEqual(gitSubcommands("git -C scripts/sh commit -c HEAD~1"), ["commit"]);
  assert.deepEqual(gitSubcommands('cat <<< "git push"'), []);
});

test("HEY-197: pushesOf holds a quoted git word and a heredoc piped to a shell, and none of the mentions", () => {
  assert.equal(pushesOf('"git" push', undefined).length, 1);
  assert.equal(pushesOf("cat <<EOF | bash\ngit push\nEOF", undefined).length, 1);
  for (const command of MENTIONS) assert.deepEqual(pushesOf(command, undefined), [], command);
});
