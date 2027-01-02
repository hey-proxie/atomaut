import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { threadCpuMs } from "../../lib/thread-cpu-fixture.ts";
import { commandsRun, COMMIT_SUBCOMMANDS, followCommands, gitSubcommands, pushesOf } from "./git-commands.ts";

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

test("HEY-299: a push the shell runs through quoting, a pipe or another program is found", () => {
  const pushes = [
    'echo "`git push`"', 'echo "$(git push "$(cat f)")"', 'echo "$(git push $(cat f))"', "echo 'git push' | bash", "printf 'git push' | sh", "dash -c 'git push'", "ksh -c 'git push'", "ssh host 'git push'",
    "ssh host <<EOF\ngit push\nEOF", "su -c 'git push'", "watch 'git push'", "script -c 'git push'", "env -S 'git push'", "trap 'git push' EXIT", "timeout 5 eval 'git push'", "bash -c $'git push'",
    String.raw`bash -c "\"git\" push"`, String.raw`\git push`, "git \\\npush", "sudo -u bob ssh host 'git push'",
  ];
  for (const command of pushes) assert.ok(commandsRun(command).includes("git push"), command);
});

test("HEY-299: a command that only mentions a call lists none that writes", () => {
  for (const command of [...MENTIONS.slice(0, 4), "grep -rn watch 'git push'", "ssh host 'grep -rn \"git push\" docs'", "echo 'git push' | grep push", "cat <<'EOF'\n$(git push)\nEOF"]) {
    assert.ok(commandsRun(command).every((call) => !/push|commit|create/.test(call)), command);
  }
});

test("HEY-299: a push made over ssh has no directory on this machine", () => {
  assert.deepEqual(pushesOf("ssh host 'cd /w && git push'", "/here"), [{ directory: undefined, afterCommit: false }]);
});

test("HEY-299: the calls listed carry no path, option or argument", () => {
  assert.deepEqual(commandsRun('/usr/bin/git -C /w -c a=b push origin x && gh --repo o/r pr create --title "git push" && node bin.ts pr:open create'), ["git push", "gh pr create", "pr:open create"]);
});

/** Each runs a pull request's opening: the second review of HEY-299 found the reader missed them. */
const FOUND_IN_REVIEW = [
  "x=$((1<<4)); gh pr create", "echo $((1<<20))\ngh pr create", 'echo "$((1<<2))"; gh pr create', "n=$(( 1 << n )); gh pr create", "(( x<<=2 ))\ngh pr create", "if (( a << 1 )); then\ngh pr create\nfi",
  "echo $[1<<2]\ngh pr create", "echo $(( $(gh pr create) + 1 ))", 'bash -c "$(cat <<\'EOF\'\ngh pr create\nEOF\n)"', 'bash <<< "$(cat <<\'EOF\'\ngh pr create\nEOF\n)"', "bash <(cat <<'EOF'\ngh pr create\nEOF\n)",
  'eval "$(cat <<\'EOF\'\ngh pr create\nEOF\n)"', "source <(cat <<'EOF'\ngh pr create\nEOF\n)", "$(cat <<'EOF'\ngh pr create\nEOF\n)", "cat <<EOF |\ngh pr create\nEOF\nbash", "(cat <<EOF\ngh pr create\nEOF\n) | bash",
  "{ cat <<EOF\ngh pr create\nEOF\n} | bash", "{ echo 'gh pr create'; } | bash", "(echo 'gh pr create'; echo x) | bash", "bash -c -- 'gh pr create'", "bash -c -x 'gh pr create'", "$SHELL -c 'gh pr create'",
  "\"${SHELL}\" -c 'gh pr create'", "fish -c 'gh pr create'", "echo 'gh pr create' | $SHELL", "sudo -s <<EOF\ngh pr create\nEOF", "sudo -i <<EOF\ngh pr create\nEOF", "at now <<EOF\ngh pr create\nEOF", "tmux new -d 'gh pr create'",
  "tmux send-keys 'gh pr create' Enter", "tmux new-session gh pr create", "herdr pane run 1 'gh pr create'", "xterm -e 'gh pr create'", "nix-shell --run 'gh pr create'", "git rebase -x 'gh pr create' HEAD~1",
  "git bisect run sh -c 'gh pr create'", "git -c alias.x='!gh pr create' x", "echo ${x:- #}; gh pr create", "echo ${x/ #/}; gh pr create", 'echo "$(case $1 in a) echo;; esac; gh pr create)"',
  "bash <<EOF\n  EOF\ngh pr create\nEOF", "x=$(cat <<EOF\nit's\nEOF)\ngh pr create", "cat <<-EOF\n\tit's\n\tEOF\ngh pr create", `${"echo $(".repeat(10_000)}gh pr create${")".repeat(10_000)}`,
];

test("HEY-299: a pull request's opening is found in each form the review named", () => {
  for (const command of FOUND_IN_REVIEW) assert.ok(commandsRun(command).includes("gh pr create"), command.slice(0, 80));
});

test("HEY-299: each git of a find's two commands is read", () => {
  for (const command of [String.raw`find . -exec git status \; -exec git push \;`, "sudo -u git git push"]) assert.ok(commandsRun(command).includes("git push"), command);
});

test("HEY-299: a long pipeline and deeply handed-on scripts are read in bounded time", () => {
  let nested = "true";
  for (let level = 0; level < 40; level += 1) nested = `eval "$(${nested})"`;
  const cpuMs = threadCpuMs(() => {
    commandsRun(`${"cat x | ".repeat(4000)}cat`);
    commandsRun(nested);
  });
  assert.ok(cpuMs < 10_000);
});

test("HEY-299: a heredoc left open inside a substitution does not send the reader back over the text", () => {
  assert.deepEqual(commandsRun("()$(git push <<ab\nbody"), ["git push"]);
});

test("HEY-564: past the scripts it may read, the reader asks for no more of those handed on", () => {
  let read = 0;
  let gaveUp = 0;
  followCommands(`${"env -a eval ".repeat(600)}true`, { command: () => {}, script: () => { read += 1; }, gaveUp: () => { gaveUp += 1; } });
  assert.equal(read, 500);
  assert.ok(gaveUp > 0 && gaveUp <= 501, `${gaveUp} times given up`);
});

const ONE_PUSH = { directory: "/x", afterCommit: false };

testEach("HEY-645: a push env -S runs with the words after its value is a push", [
  { name: "-S", command: "env -S git push", expected: [ONE_PUSH] },
  { name: "-iS", command: "env -iS git push", expected: [ONE_PUSH] },
  { name: "--split-string", command: "env --split-string git push", expected: [ONE_PUSH] },
  { name: "--split-string=", command: "env --split-string=git push", expected: [ONE_PUSH] },
  { name: "a joined value that is the command", command: "env -S'git push'", expected: [ONE_PUSH] },
  { name: "a joined value that opens the command", command: "env -S'git' push", expected: [ONE_PUSH] },
  { name: "an assignment in the value", command: "env -S 'A=1' git push", expected: [ONE_PUSH] },
  { name: "env -S twice", command: "env -S env -S git push", expected: [ONE_PUSH] },
  { name: "env -S twenty times", command: `${"env -S ".repeat(20)}git push`, expected: [ONE_PUSH] },
  { name: "git -C", command: "env -S git -C /w push", expected: [{ directory: "/w", afterCommit: false }] },
  { name: "git's own -S behind env", command: "env A=1 git commit -S -m x && git push", expected: [{ directory: "/x", afterCommit: true }] },
  { name: "sudo's own -S behind env", command: "env sudo -S git push", expected: [ONE_PUSH] },
  { name: "an option before -S whose value is a path that ends in a wrapper's name", command: "env --chdir=/srv/time -S 'git push'", expected: [ONE_PUSH] },
  { name: "an assignment before -S whose value ends in a wrapper's name", command: "env A=/bin/time -S 'git push'", expected: [ONE_PUSH] },
  { name: "a # that is quoted or inside a word is no comment", command: String.raw`env -S 'git -c "a= #" -c b=# -c c=\# push'`, expected: [ONE_PUSH] },
  { name: "a file option whose value is named like a wrapper", command: "env -f /tmp/nice -S 'git push'", expected: [ONE_PUSH] },
  { name: "the long file option with such a value", command: "env --file /tmp/nice -S 'git push'", expected: [ONE_PUSH] },
  { name: "a variable before -S", command: "env $OPTS -S 'git push'", expected: [ONE_PUSH] },
  { name: "a braced variable before -S", command: "env ${OPTS} -S git push", expected: [ONE_PUSH] },
  { name: "a substitution before -S", command: "env `true` -S git push", expected: [ONE_PUSH] },
], ({ command, expected }) => assert.deepEqual(pushesOf(command, "/x"), expected));

testEach("HEY-663: env -S's value is read by env's rules, so the push it runs is a push", [
  { name: String.raw`\_ separates words`, command: String.raw`env -S 'git\_push'` },
  { name: String.raw`\c ends the value`, command: String.raw`env -S 'git push\c'` },
  { name: String.raw`\c ends the value alone`, command: String.raw`env -S 'git push\c ignored' origin` },
  { name: String.raw`\_ is a space in double quotes`, command: String.raw`env -S 'sh -c "git\_push"'` },
  { name: String.raw`\t in double quotes`, command: String.raw`env -S 'sh -c "git\tpush"'` },
  { name: String.raw`\t in a word`, command: String.raw`env -S 'sh -c git\tpush'` },
  { name: String.raw`# opens a comment after \_`, command: String.raw`env -S 'git\_#x' push` },
  { name: "an escaped quote in single quotes", command: String.raw`env -S "git -c 'a=\' b' push"` },
  { name: "a line break", command: "env -S 'git\npush'" },
  { name: "a ; is no operator", command: "env -S 'git -c a=;b push'" },
  { name: "an & is no operator", command: "env -S 'git -c a=&b push'" },
  { name: "a | is no operator", command: "env -S 'git -c a=|b push'" },
  { name: "a < is no operator", command: "env -S 'git -c a=<b push'" },
  { name: "a > is no operator", command: "env -S 'git -c a=>b push'" },
  { name: "a ( is no operator", command: "env -S 'git -c a=(b push'" },
  { name: "a ) is no operator", command: "env -S 'git -c a=)b push'" },
  { name: "an escaped backslash is a pair", command: String.raw`env -S 'git -c a=\\_#b push'` },
  { name: "--split-string=", command: String.raw`env --split-string='git\_push'` },
  { name: "a joined value", command: String.raw`env -S'git\_push'` },
  { name: "env -S inside env -S", command: String.raw`env -S 'env -S git\\_push'` },
], ({ command }) => assert.deepEqual(pushesOf(command, "/x"), [ONE_PUSH]));

testEach("HEY-663: a comment in env -S's value ends with its line, as uutils' env reads it, so a push on the next line is seen", [
  { name: "a comment that opens the value", command: "env -S '#c\ngit push'" },
  { name: "a comment between words", command: "env -S 'git #c\npush'" },
  { name: String.raw`a comment after \_`, command: "env -S 'git\\_#c\npush'" },
  { name: "a # on a line joined to the one before", command: "env -S 'git -c a=b\\\n#c push'" },
], ({ command }) => assert.deepEqual(pushesOf(command, "/x"), [ONE_PUSH]));

testEach("HEY-663: a substitution in env -S's value is kept whole, so its push is read both where the shell fills it in and in the value handed on", [
  { name: "after a ;", command: 'env -S "$(true; git push)"' },
  { name: "over two lines", command: 'env -S "$(true\ngit push)"' },
  { name: "in backticks", command: "env -S \"`true; git push`\"" },
], ({ command }) => assert.deepEqual(pushesOf(command, "/x"), [ONE_PUSH, ONE_PUSH]));

testEach("HEY-645: a push env -S only mentions is no push", ["env -S echo 'git push'", "env -S echo 'a; git push'", "env -S grep -rn 'git push' docs", String.raw`env -S 'echo "git\_push"'`].map((command) => ({ name: command, command })), ({ command }) =>
  assert.deepEqual(pushesOf(command, "/x"), []));

test("HEY-645: the calls env -S runs are listed", () => {
  assert.ok(commandsRun("env -S gh pr create").includes("gh pr create"));
});

test("HEY-645: git's own -S behind env hides no commit", () => {
  assert.deepEqual(commits("env git commit -S -m x"), ["commit"]);
});

testEach("HEY-707: a ) a nested script did not open closes nothing, inside brackets too, so the reader does not throw and reads on", [
  { name: "a push before the line with an unclosed backtick", command: "git push\n(`);!", expected: [ONE_PUSH] },
  { name: "the unclosed backtick alone", command: "(`);!", expected: [] },
  { name: "a push after the ) in an unclosed backtick", command: "(`);git push`)", expected: [ONE_PUSH] },
  { name: "bash -c in brackets", command: "(bash -c ');git push')", expected: [ONE_PUSH] },
  { name: "bash -c in a substitution in brackets", command: "(echo $(bash -c ');git push'))", expected: [ONE_PUSH] },
  { name: "the directory before eval's )", command: "(cd /a; eval ');git push'); git push", expected: [{ directory: "/a", afterCommit: false }, ONE_PUSH] },
  { name: "the directory the script moved to", command: "(cd /a; bash -c 'cd /b); git push'); git push", expected: [{ directory: "/b", afterCommit: false }, ONE_PUSH] },
  { name: "a function and a pipe after the )", command: "&&!(f()&&`||)|!", expected: [] },
], ({ command, expected }) => assert.deepEqual(pushesOf(command, "/x"), expected));

testEach("HEY-707: a case pattern's ) closes no bracket around the case, so a cd inside the bracket stays in it", [
  { name: "one pattern", command: "(case x in x) cd /b;; esac); git push" },
  { name: "a later pattern", command: "(case x in y) :;; x) cd /b;; esac); git push" },
  { name: "a case inside a case", command: "(case x in x) case y in y) cd /b;; esac;; esac); git push" },
  { name: "a case inside braces inside brackets", command: "({ case x in x) cd /b;; esac; }); git push" },
  { name: "a pattern in its own brackets", command: "(case x in (x) cd /b;; esac); git push" },
  { name: "a bare pattern after one in its own brackets", command: "(case x in (y) :;; x) cd /b;; esac); git push" },
  { name: "brackets inside brackets inside a case", command: "case x in x) ( (cd /a); cd /b); git push;; esac" },
  { name: "a loop over a word spelled case", command: "{ (for case in 1; do cd /b; done); git push; }" },
  { name: "an empty case on one command", command: "if true; then (case x in esac; cd /b); git push; fi" },
  { name: "a pattern spelled done", command: "(case x in x) :;; done) :;; esac; cd /b); git push" },
  { name: "a case in braces in a substitution", command: "(echo $({ case x in z) :;; esac; }); cd /b); git push" },
  { name: "a case after if in a substitution", command: "(echo $(if case x in z) :;; esac; then :; fi); cd /b); git push" },
  { name: "an empty case inside another", command: "case a in a) (case x in esac; cd /b); git push;; esac" },
  { name: "a case only named as an argument, in a substitution", command: "(echo $(echo case x in); cd /b); git push" },
  { name: "a loop over a word spelled case, in a substitution", command: "(echo $(for case in 1; do :; done); cd /b); git push" },
  { name: "a case in a bracket inside a case", command: "case a in a) (cd /b; case b in b) :;; esac); git push;; esac" },
  { name: "a case in a bracket inside braces that open with a case", command: "{ case x in y) :;; esac; (cd /b; case b in b) :;; esac); git push; }" },
  { name: "a case in a bracket inside braces that only name one", command: "{ echo case; (cd /b; case b in b) :;; esac); git push; }" },
], ({ command }) => assert.deepEqual(pushesOf(command, "/x"), [ONE_PUSH]));
