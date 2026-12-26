// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- only pre-tool-use verdicts, which decide on text; no stop reads a pull request, so nothing reaches a GitHub account
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { main, toolVerdict, isHeldCommand } from "../hook.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { defaultBinDirectory, PLANNING_DENY, PROTECTED_FILE, protectedPaths, READY_FILE } from "../worker-files/worker-files.ts";
import type { CallForm, StateRun } from "./hook-mentions.types.ts";
import assert from "node:assert/strict";

/** A run on a machine with `tickets.drafts: false`: {@link runDirectory} with the board's mark of it. */
function readyDirectory(): string {
  const directory = runDirectory();
  writeFileSync(join(directory, READY_FILE), "");
  return directory;
}

/** A run's folder with `deny.json` as `deny` when given, and else a pre-PR review configured and not yet run. */
function runDirectory(deny?: typeof PLANNING_DENY): string {
  const directory = temporaryDirectory("ticket-hook-mentions-");
  const binDirectory = defaultBinDirectory(homedir());
  writeFileSync(join(directory, PROTECTED_FILE), JSON.stringify(protectedPaths(binDirectory)));
  if (deny === undefined) writeFileSync(join(directory, "pr-review.json"), `${JSON.stringify("a11ign:clean-code-review")}\n`);
  else writeFileSync(join(directory, "deny.json"), JSON.stringify(deny));
  return directory;
}

const verdict = (directory: string, command: string) => main(JSON.stringify({ tool_name: "Bash", tool_input: { command } }), ["pre-tool-use", directory]);

test("HEY-299: before a review, a command that only names gh pr create is let through", () => {
  const directory = runDirectory();
  for (const command of ['grep -rn "gh pr create" docs', "cat > notes.md <<'EOF'\nthen run gh pr create\nEOF", 'grep -rn "git push" docs']) {
    assert.deepEqual(verdict(directory, command), { code: 0, say: [] }, command);
  }
});

test("HEY-299: a planning run may search for and write about a push, a commit and a pull request", () => {
  const directory = runDirectory(PLANNING_DENY);
  const reads = [
    'git grep -n "git push"',
    "git log --grep 'git commit'",
    'git grep -n "gh pr create"',
    "cat > plan.md <<'EOF'\nthe worker runs git push and then gh pr create\nEOF",
    'grep -rn watch "git push"',
    "ssh host 'grep -rn \"git push\" docs'",
    'systemctl status x && git grep "git push"',
  ];
  for (const command of reads) assert.equal(verdict(directory, command).code, 0, command);
  const systemd = verdict(directory, "systemctl status x && git push");
  assert.equal(systemd.code, 2);
  assert.match(systemd.say.join("\n"), /atomaut process/);
});

/** The text patterns the two gates matched against the whole command before HEY-299. */
const OLD_PATTERNS = [/\bgh\s+pr\s+create\b|\bpr:open\s+create\b/, ...PLANNING_DENY.slice(0, 2).map(({ pattern }) => new RegExp(pattern))];
const isHeldAsText = (command: string): boolean => OLD_PATTERNS.some((pattern) => pattern.test(command));

const escaped = (call: string): string => call.replaceAll('"', String.raw`\"`);
const first = (call: string): string => call.slice(0, call.indexOf(" "));
const rest = (call: string): string => call.slice(call.indexOf(" ") + 1);

/** Each way of running a call. The second value is false for a form the old text match missed: newly held. */
const FORMS: readonly (readonly [CallForm, boolean])[] = [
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
  [(c) => String.raw`bash -c "bash -c \"${escaped(c)}\""`, true],
  [(c) => `eval '${c}'`, true],
  [(c) => `timeout 5 eval '${c}'`, true],
  [(c) => `bash <<< '${c}'`, true],
  [(c) => `bash <<EOF\n${c}\nEOF`, true],
  [(c) => `cat <<EOF | bash\n${c}\nEOF`, true],
  [(c) => `cat <<EOF\n$(${c})\nEOF`, true],
  [(c) => `echo '${c}' | bash`, true],
  [(c) => `printf '${c}' | sh`, true],
  [(c) => String.raw`printf '%s\n' 'true' '${c}' | sh`, true],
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
  [(c) => String.raw`bash -c "\"${first(c)}\" ${escaped(rest(c))}"`, false],
  [(c) => `\\${c}`, true],
  [(c) => `${first(c)} \\\n${rest(c)}`, false],
];

const CALLS = ["git push", "git commit -m x", "gh pr create --draft --title t"];
const RUNS = CALLS.flatMap((call) => FORMS.map(([form, heldBefore]) => ({ command: form(call), isCommit: call.startsWith("git commit"), heldBefore })));

test("HEY-299: every form that runs a push, a commit or gh pr create is still refused to a planner", () => {
  const planner = runDirectory(PLANNING_DENY);
  for (const { command } of RUNS) assert.equal(verdict(planner, command).code, 2, command);
});

test("HEY-299: every form that runs a push or gh pr create is held until the review has run", () => {
  const reviewer = runDirectory();
  const held = [...RUNS.filter(({ isCommit }) => !isCommit).map(({ command }) => command), "node bin.ts pr:open create --title t", "gh -R o/r pr create --draft"];
  for (const command of held) assert.match(verdict(reviewer, command).say.join("\n"), /run the `a11ign:clean-code-review` skill/, command);
});

test("HEY-299: each form is marked as the old text patterns held it, so none held before is lost and the newly held ones are named", () => {
  for (const { command, heldBefore } of RUNS) assert.equal(isHeldAsText(command), heldBefore, command);
});

const draft = (command: string) => toolVerdict("Bash", { command }, {});

test("HEY-299: the draft rule refuses a gh pr create that runs, and not one that is named", () => {
  for (const command of ["gh pr create --title t", "sh -c 'gh pr create --title t'"]) assert.match(draft(command).say.join("\n"), /open the pull request as a draft/, command);
  for (const command of ["gh pr create --draft --title t", 'grep -rn "gh pr create" docs']) assert.equal(draft(command).code, 0, command);
});

/** The four forms a real call passed the guards in after HEY-299, and their variants (HEY-304). */
const UNREAD_FORMS: readonly CallForm[] = [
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
  (c) => String.raw`echo '${c}' > d.sh; find . -name '*.sh' -exec sh {} \;`,
  (c) => `${"echo $(".repeat(101)}${c}${")".repeat(101)}`,
  (c) => `${"eval true; ".repeat(501)}eval true; echo '${c}'`,
];

const unreadRuns = (calls: readonly string[]): string[] => calls.flatMap((call) => UNREAD_FORMS.map((form) => form(call)));

test("HEY-304: a push or gh pr create the reader cannot follow is held until the review has run", () => {
  const reviewer = runDirectory();
  const held = [...unreadRuns(["git push", "gh pr create --draft"]), `node -e "sh('git -C /w push')"`, `node -e "sh('node bin.ts pr:open create')"`];
  for (const command of held) assert.match(verdict(reviewer, command).say.join("\n"), /run the `a11ign:clean-code-review` skill/, command.slice(0, 80));
});

test("HEY-304: a gh pr create with no --draft that the reader cannot follow is refused by the draft rule", () => {
  for (const command of unreadRuns(["gh pr create"])) assert.match(toolVerdict("Bash", { command }, {}).say.join("\n"), /open the pull request as a draft/, command.slice(0, 80));
});

test("HEY-304: a push, a commit and gh pr create the reader cannot follow are refused to a planner", () => {
  const planner = runDirectory(PLANNING_DENY);
  for (const command of unreadRuns(["git push", "git commit -m x", "gh pr create --draft"])) assert.match(verdict(planner, command).say.join("\n"), /planning run/, command.slice(0, 80));
});

test("HEY-304: a command that only mentions a call still passes when the reader is sure of it", () => {
  const reviewer = runDirectory();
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

/** The commands of a pipeline long enough that a reader whose time grows with the square of its length takes over 10 s on any machine, and one that reads each command once takes a fraction of a second. */
const LONG_PIPELINE = 20_000;

test("HEY-304: a long pipeline and a long run of git options are judged in bounded time", () => {
  const started = Date.now();
  toolVerdict("Bash", { command: `${"x | ".repeat(LONG_PIPELINE)}x` }, {});
  isHeldCommand(`docker x 'git ${"--a ".repeat(40)}x'`);
  assert.ok(Date.now() - started < 10_000);
});

const READY_WHY = /marking a pull request ready is the person's/;
const READY_CALL = "gh pr ready 12";

test("HEY-332: a command that only mentions gh pr ready is let through", () => {
  const mentions = [
    'grep -rn "gh pr ready" docs',
    'git grep -n "gh pr ready"',
    "cat > notes.md <<'EOF'\nthen run gh pr ready 12\nEOF",
    'git commit -m "then gh pr ready 12"',
  ];
  for (const directory of [runDirectory(), readyDirectory()]) for (const command of mentions) assert.deepEqual(verdict(directory, command), { code: 0, say: [] }, command);
});

test("HEY-332: every form that runs gh pr ready for a number is refused", () => {
  const forms = [...FORMS.map(([form]) => form), ...UNREAD_FORMS].map((form) => form(READY_CALL));
  const more = [String.raw`find . -exec gh pr view 1 \; -exec gh pr ready 2 \;`, "gh -R o/r pr ready 12"];
  for (const directory of [runDirectory(), readyDirectory()]) for (const command of [...forms, ...more]) assert.match(verdict(directory, command).say.join("\n"), READY_WHY, command.slice(0, 80));
});

test("HEY-332: a gh pr ready with no argument is refused when it may be given one or names a repository", () => {
  const directory = readyDirectory();
  const held = ["echo 12 | xargs gh pr ready", "parallel gh pr ready ::: 12", "echo 12 | xargs sh -c 'gh pr ready'", "gh -R o/r pr ready", "gh pr ready --repo=o/r", "gh pr ready -Ro/r"];
  for (const command of held) assert.match(verdict(directory, command).say.join("\n"), READY_WHY, command);
  assert.equal(verdict(directory, "cd x && gh pr ready 2>&1 | tail").code, 0);
});

test("HEY-332: a long pipeline that mentions a board file is judged in bounded time", () => {
  const started = Date.now();
  assert.equal(toolVerdict("Bash", { command: `${"x | ".repeat(LONG_PIPELINE)}grep ready-run f` }, {}).code, 0);
  assert.ok(Date.now() - started < 10_000);
});

/** A run in `<state>/tickets/HEY-1`, and the exit code of the hook on a command of its, run in `cwd` (a worktree of its when absent). */
function stateRun(): StateRun {
  const state = temporaryDirectory("ticket-hook-state-");
  const ticket = join(state, "tickets", "HEY-1");
  mkdirSync(ticket, { recursive: true });
  const worktree = join(state, "tickets", "worktrees", "HEY-1");
  const judge = (command: string, cwd = worktree) => main(JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }), ["pre-tool-use", ticket]).code;
  return { state, ticket, judge };
}

test("HEY-332: a command that reads or mentions a board file is let through", () => {
  const { ticket, judge } = stateRun();
  const mentions = [
    "git grep -n ready-run",
    `sed -n 1,5p ${ticket}/ready-run`,
    `cat ${ticket}/waiting.json`,
    "find . -name ready-run",
    'git commit -m "then ready-run"',
    "cat > notes.md <<'EOF'\nthe board writes ready-run\nEOF",
    "python3 - <<'E'\np = 'a.test.ts'\nopen(p, 'w').write('touch /state/tickets/NBF-1/ready-run')\nE",
  ];
  for (const command of mentions) assert.equal(judge(command), 0, command);
});

const pythonWrite = (path: string): string => `open("${path}", "w")`;
/** Each way of running Python that writes `path`: none of which a reader here reads. */
const pythonRuns = (path: string): string[] => [
  `python3 -c '${pythonWrite(path)}'`,
  `python3 - <<'E'\n${pythonWrite(path)}\nE`,
  `cat > x.py <<'E'\n${pythonWrite(path)}\nE\npython3 x.py`,
];

test("HEY-332: unread code that reaches the board's folders is refused", () => {
  const { state, ticket, judge } = stateRun();
  for (const command of [...pythonRuns(`${ticket}/ready-run`), ...pythonRuns("../ready-run")]) assert.equal(judge(command), 2, command);
  for (const cwd of [ticket, state]) for (const command of pythonRuns("ready-run")) assert.equal(judge(command, cwd), 2, `${cwd}: ${command}`);
  for (const command of pythonRuns("ready-run")) assert.equal(judge(command), 0, `from a worktree: ${command}`);
});

/** The hook's exit code on `command`, run from a worktree of a run whose state folder is `~/hey-332-no-such-state/atomaut`. */
function judgeFromHome(command: string): number {
  const state = join(homedir(), "hey-332-no-such-state", "atomaut");
  const cwd = join(state, "tickets", "worktrees", "HEY-1");
  return toolVerdict("Bash", { command }, { ticketDir: join(state, "tickets", "HEY-1"), cwd }).code;
}

const python = (path: string) => `python3 -c '${pythonWrite(path)}'`;

test("HEY-332: unread code after a cd into the board's folders, or above them, is refused", () => {
  const refused = [
    `cd ~/hey-332-no-such-state && ${python("atomaut/ready-run")}`,
    `cd $HOME/hey-332-no-such-state; ${python("atomaut/ready-run")}`,
    `cd && ${python("ready-run")}`,
    `cd ~ && cd hey-332-no-such-state && cd atomaut && ${python("ready-run")}`,
    `pushd ~/hey-332-no-such-state/atomaut/tickets && ${python("ready-run")}`,
    `cd ../../HEY-1 && ${python("ready-run")}`,
    String.raw`bash -c 'cd ~/hey-332-no-such-state/atomaut && node -e "rm(\"ready-run\")"'`,
  ];
  for (const command of refused) assert.equal(judgeFromHome(command), 2, command);
});

test("HEY-332: unread code after a cd that stays clear of the board's folders is let through", () => {
  const run = `python3 -c '${pythonWrite("ready-run")}'`;
  for (const command of [`cd /nowhere-hey-332 && ${run}`, `cd src && ${run}`, `cd ~/hey-332-no-such-state/atomaut/tickets/worktrees/HEY-1 && ${run}`]) {
    assert.equal(judgeFromHome(command), 0, command);
  }
});

test("HEY-332: the board's folder named with ~ or $HOME is told as the absolute one", () => {
  const ticket = join(homedir(), "hey-332-no-such-state", "tickets", "HEY-1");
  for (const home of ["~", "$HOME", "${HOME}", homedir(), "\" + os.environ[\"HOME\"] + \""]) {
    const command = `python3 -c '${pythonWrite(`${home}/hey-332-no-such-state/tickets/HEY-2/ready-run`)}'`;
    assert.equal(toolVerdict("Bash", { command }, { ticketDir: ticket }).code, 2, command);
  }
});
