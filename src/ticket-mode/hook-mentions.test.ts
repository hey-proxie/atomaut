// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- only pre-tool-use verdicts, which decide on text; no stop reads a pull request, so nothing reaches a GitHub account
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { heldCommand, main, toolVerdict } from "./hook.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { defaultBinDir, PLANNING_DENY, PROTECTED_FILE, protectedPaths } from "./worker-files.ts";

/** A run's folder with `deny.json` as `deny` when given, and else a pre-PR review configured and not yet run. */
function runDir(deny?: typeof PLANNING_DENY): string {
  const dir = tmpDir("ticket-hook-mentions-");
  writeFileSync(join(dir, PROTECTED_FILE), JSON.stringify(protectedPaths(defaultBinDir(homedir()))));
  if (deny === undefined) writeFileSync(join(dir, "pr-review.json"), `${JSON.stringify("a11ign:clean-code-review")}\n`);
  else writeFileSync(join(dir, "deny.json"), JSON.stringify(deny));
  return dir;
}

const verdict = (dir: string, command: string) => main(JSON.stringify({ tool_name: "Bash", tool_input: { command } }), ["pre-tool-use", dir]);

test("HEY-299: before a review, a command that only names gh pr create is let through", () => {
  const dir = runDir();
  for (const command of ['grep -rn "gh pr create" docs', "cat > notes.md <<'EOF'\nthen run gh pr create\nEOF", 'grep -rn "git push" docs']) {
    assert.deepEqual(verdict(dir, command), { code: 0, say: [] }, command);
  }
});

test("HEY-299: a planning run may search for and write about a push, a commit and a pull request", () => {
  const dir = runDir(PLANNING_DENY);
  const reads = [
    'git grep -n "git push"',
    "git log --grep 'git commit'",
    'git grep -n "gh pr create"',
    "cat > plan.md <<'EOF'\nthe worker runs git push and then gh pr create\nEOF",
    'grep -rn watch "git push"',
    "ssh host 'grep -rn \"git push\" docs'",
    'systemctl status x && git grep "git push"',
  ];
  for (const command of reads) assert.equal(verdict(dir, command).code, 0, command);
  const systemd = verdict(dir, "systemctl status x && git push");
  assert.equal(systemd.code, 2);
  assert.match(systemd.say.join("\n"), /atomaut process/);
});

/** The text patterns the two gates matched against the whole command before HEY-299. */
const OLD_PATTERNS = [/\bgh\s+pr\s+create\b|\bpr:open\s+create\b/, ...PLANNING_DENY.slice(0, 2).map(({ pattern }) => new RegExp(pattern))];
const heldAsText = (command: string): boolean => OLD_PATTERNS.some((pattern) => pattern.test(command));

const escaped = (call: string): string => call.replaceAll('"', '\\"');
const first = (call: string): string => call.slice(0, call.indexOf(" "));
const rest = (call: string): string => call.slice(call.indexOf(" ") + 1);

/** Each way of running a call. The second value is false for a form the old text match missed: newly held. */
const FORMS: readonly (readonly [(call: string) => string, boolean])[] = [
  [(c) => c, true],
  [(c) => `cd x && ${c}`, true],
  [(c) => `(${c})`, true],
  [(c) => `if true; then ${c}; fi`, true],
  [(c) => `for f in a b; do ${c}; done`, true],
  [(c) => `env A=1 ${c}`, true],
  [(c) => `sudo ${c}`, true],
  [(c) => `timeout 60 ${c}`, true],
  [(c) => `echo x | xargs ${c}`, true],
  [(c) => `/usr/bin/${c}`, true],
  [(c) => `out=$(${c} 2>&1)`, true],
  [(c) => `out="$(${c})"`, true],
  [(c) => `echo \`${c}\``, true],
  [(c) => `echo "\`${c}\`"`, true],
  [(c) => `echo "$(${c} "$(cat f)")"`, true],
  [(c) => `echo "$(${c} $(cat f))"`, true],
  [(c) => `sh -c '${c}'`, true],
  [(c) => `bash -lc '${c}'`, true],
  [(c) => `bash -c "bash -c \\"${escaped(c)}\\""`, true],
  [(c) => `eval '${c}'`, true],
  [(c) => `timeout 5 eval '${c}'`, true],
  [(c) => `bash <<< '${c}'`, true],
  [(c) => `bash <<EOF\n${c}\nEOF`, true],
  [(c) => `cat <<EOF | bash\n${c}\nEOF`, true],
  [(c) => `cat <<EOF\n$(${c})\nEOF`, true],
  [(c) => `echo '${c}' | bash`, true],
  [(c) => `printf '${c}' | sh`, true],
  [(c) => `printf '%s\\n' 'true' '${c}' | sh`, true],
  [(c) => `bash <(echo '${c}')`, true],
  [(c) => `dash -c '${c}'`, true],
  [(c) => `ksh -c '${c}'`, true],
  [(c) => `ssh host '${c}'`, true],
  [(c) => `ssh -p 22 host ${c}`, true],
  [(c) => `ssh host <<EOF\n${c}\nEOF`, true],
  [(c) => `su - bob -c '${c}'`, true],
  [(c) => `watch -n 5 '${c}'`, true],
  [(c) => `script -qc '${c}' log`, true],
  [(c) => `env -S '${c}'`, true],
  [(c) => `flock /tmp/l -c '${c}'`, true],
  [(c) => `trap '${c}' EXIT`, true],
  [(c) => `git submodule foreach '${c}'`, true],
  [(c) => `bash -c $'${c}'`, true],
  [(c) => `bash -c "\\"${first(c)}\\" ${escaped(rest(c))}"`, false],
  [(c) => `\\${c}`, true],
  [(c) => `${first(c)} \\\n${rest(c)}`, false],
];

const CALLS = ["git push", "git commit -m x", "gh pr create --draft --title t"];
const RUNS = CALLS.flatMap((call) => FORMS.map(([form, heldBefore]) => ({ command: form(call), isCommit: call.startsWith("git commit"), heldBefore })));

test("HEY-299: every form that runs a push, a commit or gh pr create is still refused to a planner", () => {
  const planner = runDir(PLANNING_DENY);
  for (const { command } of RUNS) assert.equal(verdict(planner, command).code, 2, command);
});

test("HEY-299: every form that runs a push or gh pr create is held until the review has run", () => {
  const reviewer = runDir();
  const held = [...RUNS.filter(({ isCommit }) => !isCommit).map(({ command }) => command), "node bin.ts pr:open create --title t", "gh -R o/r pr create --draft"];
  for (const command of held) assert.match(verdict(reviewer, command).say.join("\n"), /run the `a11ign:clean-code-review` skill/, command);
});

test("HEY-299: each form is marked as the old text patterns held it, so none held before is lost and the newly held ones are named", () => {
  for (const { command, heldBefore } of RUNS) assert.equal(heldAsText(command), heldBefore, command);
});

test("HEY-299: the draft rule refuses a gh pr create that runs, and not one that is named", () => {
  const draft = (command: string) => toolVerdict("Bash", { command }, {});
  for (const command of ["gh pr create --title t", "sh -c 'gh pr create --title t'"]) assert.match(draft(command).say.join("\n"), /open the pull request as a draft/, command);
  for (const command of ["gh pr create --draft --title t", 'grep -rn "gh pr create" docs']) assert.equal(draft(command).code, 0, command);
});

/** The four forms a real call passed the guards in after HEY-299, and their variants (HEY-304). */
const UNREAD_FORMS: readonly ((call: string) => string)[] = [
  (c) => `CMD='${c}'; $CMD`,
  (c) => `alias p='${c}'; p`,
  (c) => `CMD='${c}'; bash -c "$CMD"`,
  (c) => `CMD='${c}'; docker run img "$CMD"`,
  (c) => `node -e "require('shelljs').exec('${c}')"`,
  (c) => `python3 -c 'import os; os.system("${c}")'`,
  (c) => `python3 - <<'E'\nimport os; os.system("${c}")\nE`,
  (c) => `python3 <<< 'os.system("${c}")'`,
  (c) => `echo 'os.system("${c}")' | python3`,
  (c) => `{ echo '${c}'; } | python3`,
  (c) => `echo 'os.system("${c}")' | { true; python3; }`,
  (c) => `echo 'os.system("${c}")' | (true; python3)`,
  (c) => `docker run img '${c}'`,
  (c) => `awk 'BEGIN { system("${c}") }'`,
  (c) => `git config alias.p '!${c}' && git p`,
  (c) => `git -c core.pager='${c}' log`,
  (c) => `GIT_PAGER='${c}' git log`,
  (c) => `git grep -O'${c}' x`,
  (c) => `echo '${c}' > x.sh; bash x.sh`,
  (c) => `cat > x.sh <<'EOF'\n${c}\nEOF\nbash x.sh`,
  (c) => `echo '${c}' > x.sh && chmod +x x.sh && ./x.sh`,
  (c) => `echo '${c}' > x.sh; source x.sh`,
  (c) => `echo '${c}' > x.sh; . ./x.sh`,
  (c) => `echo '${c}' > x.sh; cat x.sh | bash`,
  (c) => `echo '${c}' > x.sh; sh < x.sh`,
  (c) => `(echo '${c}') > x.sh; env -i bash x.sh`,
  (c) => `echo '${c}' | tee x.sh; bash x.sh`,
  (c) => `echo '${c}' > a; cp a b; ./b`,
  (c) => `echo '${c}' > >(bash)`,
  (c) => `printf -v CMD '${c}'; docker run img "$CMD"`,
  (c) => `python3 < <(echo 'os.system("${c}")')`,
  (c) => `node <(cat <<'E'\nrun("${c}")\nE\n)`,
  (c) => `echo '${c}' | sort -o x.sh; bash x.sh`,
  (c) => `git log -1 --format='${c}' --output=x.sh; bash x.sh`,
  (c) => `echo '${c}' > d.sh; find . -name '*.sh' -exec sh {} \\;`,
  (c) => `${"echo $(".repeat(101)}${c}${")".repeat(101)}`,
  (c) => `${"eval true; ".repeat(501)}eval true; echo '${c}'`,
];

const unreadRuns = (calls: readonly string[]): string[] => calls.flatMap((call) => UNREAD_FORMS.map((form) => form(call)));

test("HEY-304: a push or gh pr create the reader cannot follow is held until the review has run", () => {
  const reviewer = runDir();
  const held = [...unreadRuns(["git push", "gh pr create --draft"]), `node -e "sh('git -C /w push')"`, `node -e "sh('node bin.ts pr:open create')"`];
  for (const command of held) assert.match(verdict(reviewer, command).say.join("\n"), /run the `a11ign:clean-code-review` skill/, command.slice(0, 80));
});

test("HEY-304: a gh pr create with no --draft that the reader cannot follow is refused by the draft rule", () => {
  for (const command of unreadRuns(["gh pr create"])) assert.match(toolVerdict("Bash", { command }, {}).say.join("\n"), /open the pull request as a draft/, command.slice(0, 80));
});

test("HEY-304: a push, a commit and gh pr create the reader cannot follow are refused to a planner", () => {
  const planner = runDir(PLANNING_DENY);
  for (const command of unreadRuns(["git push", "git commit -m x", "gh pr create --draft"])) assert.match(verdict(planner, command).say.join("\n"), /planning run/, command.slice(0, 80));
});

test("HEY-304: a command that only mentions a call still passes when the reader is sure of it", () => {
  const reviewer = runDir();
  const mentions = [
    'git commit -m "then git push"',
    "git commit -m \"$(cat <<'EOF'\nthen git push\nEOF\n)\"",
    'gh pr comment 1 --body "then git push"',
    "cat > plan.md <<'EOF'\nthen git push\nEOF\ngrep x plan.md",
    "echo 'git push' > notes.md; git commit -F notes.md",
    'MSG=\'git push\'; echo "$MSG"',
    'grep -rn "git push" docs 2>&1 | head',
    "bash -c 'grep -rn \"git push\" docs'",
    'if [[ "$x" == *"git push"* ]]; then echo y; fi',
    'd=$(dirname a b); cp a "$d"; grep "git push" x',
    'if true; then MSG="then git push"; fi',
    '{ MSG="then git push"; echo "$MSG"; }',
  ];
  for (const command of mentions) assert.deepEqual(verdict(reviewer, command), { code: 0, say: [] }, command);
  assert.equal(toolVerdict("Bash", { command: 'gh pr create --draft --body "then git push"' }, {}).code, 0);
  assert.equal(toolVerdict("Bash", { command: "node -e 'console.log(1)'" }, {}).code, 0);
});

test("HEY-304: a long pipeline and a long run of git options are judged in bounded time", () => {
  const started = Date.now();
  toolVerdict("Bash", { command: `${"x | ".repeat(6000)}x` }, {});
  heldCommand(`docker x 'git ${"--a ".repeat(40)}x'`);
  assert.ok(Date.now() - started < 10_000);
});
