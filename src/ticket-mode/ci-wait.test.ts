// no-token: gh -- the hook decides on text; nothing is run
// A11-306: a worker that waits on CI (`gh pr checks … --watch`, `gh run watch`, a `sleep` over a minute) is refused by the Bash hook, with the board waking the run in the message; and (HEY-46) so is one that keeps the pause under the minute and reads CI in the same command.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CI_WAIT_WHY, ciWaitRefusal, END_AT_PUSH, LONGEST_SLEEP_SECONDS, PAUSE_BEFORE_READ_SECONDS } from "./ci-wait.ts";
import { toolVerdict } from "./hook.ts";

const verdict = (command: string) => toolVerdict("Bash", { command });
const URL = "https://github.com/a11ign/agent-org/pull/1957";

test("A11-306: `gh pr checks … --watch` is refused by the Bash hook, whatever else the command says", () => {
  for (const command of [
    "gh pr checks --watch",
    "gh pr checks 1957 --watch",
    `gh pr checks ${URL} --watch --interval 30`,
    `gh pr checks --watch ${URL}`,
    `gh pr checks ${URL} --watch=true`,
    `gh -R a11ign/agent-org pr checks 1957 --watch`,
    `gh --repo a11ign/agent-org pr checks 1957 --watch --fail-fast`,
    `cd /work/agent-org && gh pr checks 1957 --watch`,
    `timeout 600 gh pr checks ${URL} --watch`,
    `GH_PAGER=cat gh pr checks ${URL} --watch`,
    `gh pr checks ${URL} --watch | tee checks.log`,
    `until gh pr checks 1957 --watch; do sleep 5; done`,
    `(gh pr checks 1957 --watch)`,
    `/usr/bin/gh pr checks 1957 --watch`,
    `timeout -s KILL 600 gh pr checks 1957 --watch`,
    `timeout --kill-after=5 600 gh pr checks 1957 --watch`,
    `gh pr checks 1957 --watch > checks.log 2>&1`,
    `gh pr create --draft --title t --body 'closes the gap'; gh pr checks 1957 --watch`,
  ]) {
    const refused = verdict(command);
    assert.equal(refused.code, 2, command);
    assert.match(refused.say[0], /gh pr checks --watch waits on CI: the board watches the checks and the review, and wakes this run/, command);
  }
});

test("A11-306: `gh run watch` is refused by the Bash hook", () => {
  for (const command of ["gh run watch", "gh run watch 40382975143", "gh run watch 40382975143 --exit-status", "gh -R a11ign/agent-org run watch 1", "nohup gh run watch 7 &", "/opt/bin/gh run watch 7"]) {
    const refused = verdict(command);
    assert.equal(refused.code, 2, command);
    assert.match(refused.say[0], /gh run watch waits on CI: the board watches the checks and the review, and wakes this run/, command);
  }
});

test("A11-306: a `sleep` over 60 seconds is refused by the Bash hook, however its duration is written", () => {
  for (const command of ["sleep 61", "sleep 120", "sleep 300 && gh pr checks 1", "sleep 2m", "sleep 1.5m", "sleep 1h", "sleep 30 31", "sleep 1m 1s", "sleep 60.5", "sleep infinity",
    "for i in 1 2 3; do sleep 90; done", "while true; do gh pr checks 1; sleep 120; done", "echo waiting; sleep 600",
    "sleep 300 2>&1", "sleep 300 > /dev/null", "sleep 300 2>/dev/null &", "sleep 300 # wait for the checks", "/bin/sleep 300", "timeout -s KILL 900 sleep 300"]) {
    const refused = verdict(command);
    assert.equal(refused.code, 2, command);
    assert.match(refused.say[0], /a sleep over 60 s waits on CI: the board watches the checks and the review, and wakes this run with a new round on a red required check and on review feedback/, command);
  }
});

test("A11-306: the refusal says the board wakes the run, and tells the worker to push, write the outcome and end", () => {
  const { say } = verdict("gh pr checks 1957 --watch");
  assert.ok(say[0].includes(CI_WAIT_WHY));
  assert.match(say[0], /wakes this run with a new round on a red required check and on review feedback: push, write the outcome file and end your turn instead of waiting on CI/);
  assert.match(say[0], /: gh pr checks 1957 --watch$/, "and names the command, as the other refusals do");
});

test("A11-306: POSITIVE CONTROL: reading CI once, a short pause, and a Monitor's poll on a process are not waits on CI", () => {
  for (const command of [
    "gh pr checks 1957",
    `gh pr checks ${URL} --json name,state,link`,
    "gh pr view 1957 --json mergeable,mergeStateStatus",
    "gh run view 40382975143 --log-failed",
    "gh run list --limit 5",
    "sleep 5",
    "sleep 60",
    "sleep 1m",
    "sleep 0.5 && echo ok",
    "sleep 30 30",
    "until ! kill -0 4242; do sleep 5; done",
    "sleep $WAIT",
    "sleep $((N * 60))",
    "grep -rn 'gh run watch' src",
    `git commit -m "docs: a worker that runs gh pr checks 1957 --watch is refused"`,
    `echo "do not sleep 300"`,
    "git push -u origin admin/a11-306-end-at-the-push",
    // Text that only mentions a wait: a pull request body, a reply and a heredoc quote the commands the hook refuses.
    "gh pr create --draft --body 'The hook refuses `gh run watch` and `gh pr checks 1 --watch`.'",
    `gh pr comment 1957 --body "the worker does not \`sleep 300\` or run gh run watch"`,
    "cat > notes.md <<'EOF'\nsleep 120\ngh run watch 5\nEOF",
    "cat <<EOF | gh pr comment 1957 --body-file -\nan old worker ran: gh pr checks 1957 --watch\nEOF",
    "sleep 5 2>&1",
    "echo ok # sleep 300",
    "echo sleep 300 > notes.txt",
  ]) {
    assert.equal(verdict(command).code, 0, command);
  }
});

test("A11-306: only a sleep over the limit is a wait, so the limit is a minute", () => {
  assert.equal(LONGEST_SLEEP_SECONDS, 60);
  assert.equal(ciWaitRefusal("sleep 60"), null);
  assert.notEqual(ciWaitRefusal("sleep 61"), null);
  assert.equal(ciWaitRefusal("sleep 1m"), null);
  assert.notEqual(ciWaitRefusal("sleep 61s"), null);
});

/** Each of `commands` is refused as its `pause` with its `read`, with the board waking the run in the message. */
function assertPauseRefused(commands: readonly (readonly [command: string, pause: string, read: string])[]): void {
  for (const each of commands) assertOnePauseRefused(...each);
}

/** `command` is refused as `pause` with `read`, in the words of the refusal. */
function assertOnePauseRefused(command: string, pause: string, read: string): void {
  const refused = verdict(command);
  assert.equal(refused.code, 2, command);
  assert.ok(refused.say[0].includes(`\`${pause}\` then \`${read}\` waits on CI: ${CI_WAIT_WHY}`), `${command}: ${refused.say[0]}`);
}

test("HEY-46: each of the four waits the workers' transcripts held is refused, naming the pause and the read, and saying the board wakes the run", () => {
  assertPauseRefused([
    ["sleep 45; gh run list --branch admin/hey-76-x --limit 10 --json databaseId,workflowName,status,conclusion,url,event,headSha", "sleep 45", "gh run list"],
    ["gh pr comment 2273 --body-file /tmp/reply.md; sleep 20; gh pr view 2273 --json headRefOid,mergeable,mergeStateStatus", "sleep 20", "gh pr view"],
    ["sleep 20; gh run list --repo hey-proxie/atomaut --workflow launchd-macos --branch admin/hey-21-x --limit 3 --json databaseId,status", "sleep 20", "gh run list"],
    ["sleep 45; cd /work/HEY-144/atomaut && gh run list --workflow voice-helper.yml --commit 588dec5 --json conclusion,status,databaseId,headSha,event", "sleep 45", "gh run list"],
  ]);
});

test("HEY-46: a pause before any read of CI or of the pull request's state is refused, in either order and however the words are quoted", () => {
  assertPauseRefused([
    ["sleep 30; gh pr checks 1957", "sleep 30", "gh pr checks"],
    ["sleep 30; gh run view 1 --json status", "sleep 30", "gh run view"],
    ["sleep 30; gh -R a11ign/agent-org run view 1", "sleep 30", "gh run view"],
    ["sleep 30 && gh pr view 1 --json statusCheckRollup", "sleep 30", "gh pr view"],
    ["sleep 30; gh pr view 1 --json=title,reviewDecision", "sleep 30", "gh pr view"],
    ["sleep 30; gh pr view 1 --json reviews", "sleep 30", "gh pr view"],
    ["sleep 30; gh pr view 1 --json latestReviews", "sleep 30", "gh pr view"],
    [`sleep 30; gh pr view 1 --json "title, mergeable"`, "sleep 30", "gh pr view"],
    ["sleep 30; gh api repos/o/r/commits/abc/check-runs", "sleep 30", "gh api"],
    ["sleep 30; gh api repos/o/r/commits/abc/check-suites", "sleep 30", "gh api"],
    [`sleep 30; gh api "repos/o/r/actions/runs?branch=x&per_page=5" --jq '.workflow_runs[] | .status'`, "sleep 30", "gh api"],
    ["sleep 30; gh api -H 'Accept: application/json' repos/o/r/commits/$SHA/status", "sleep 30", "gh api"],
    [`sleep 30; gh api --paginate "repos/o/r/pulls/1/reviews"`, "sleep 30", "gh api"],
    ["sleep 10; gh run list", "sleep 10", "gh run list"],
    ["sleep 5 5; gh run list", "sleep 5 5", "gh run list"],
    [`sleep "45"; gh run list`, "sleep 45", "gh run list"],
    ["gh run list --limit 1; sleep 30", "sleep 30", "gh run list"],
    ["for i in 1 2 3; do gh run view 1; sleep 30; done", "sleep 30", "gh run view"],
    ["sleep 30 && \\\n  gh pr view 1 \\\n  --json mergeable", "sleep 30", "gh pr view"],
  ]);
});

test("HEY-46: POSITIVE CONTROL: a short retry, a pause with no read, a finished run's log and a read of no state are not waits on CI", () => {
  for (const command of [
    "sleep 5; gh run view 1 --json status",
    "sleep 9; gh run list",
    "sleep 30; gh run view 1 --log-failed",
    "sleep 30; gh run view 1 --log",
    "sleep 30; gh run view 1 \\\n --log-failed",
    "sleep 58; echo waited",
    "gh pr view 1 --json body",
    "sleep 30; gh pr view 1 --json title",
    "sleep 30; gh pr view 1",
    "sleep 30; gh api repos/o/r/issues/1/comments",
    `sleep 30; gh api repos/o/r/issues/1/comments -f body="see actions/runs"`,
    "sleep $WAIT; gh run list",
    `git commit -m "sleep 45; gh run list"`,
    `sleep 30; echo "then gh run list"`,
    "sleep 30; gh pr comment 1 --body 'gh pr checks 1 is green'",
    "cat > notes.md <<'EOF'\nsleep 45; gh run list\nEOF",
  ]) {
    assert.equal(verdict(command).code, 0, command);
  }
});

test("HEY-46: an apostrophe inside double quotes, a comment or an escape, and a continued line inside quotes, hide no wait that follows", () => {
  assertPauseRefused([
    ['sleep 30; gh pr comment 5 --body "one \\\ntwo" && gh pr view 5 --json mergeable && echo "done"', "sleep 30", "gh pr view"],
    [`gh pr comment 1 --body "it's done"; sleep 30; gh run list --branch 'x'`, "sleep 30", "gh run list"],
    ["# the run's state\nsleep 30; gh run list --branch 'x'", "sleep 30", "gh run list"],
    ["echo don\\'t; sleep 30; gh run list --branch 'x'", "sleep 30", "gh run list"],
  ]);
});

test("HEY-46: a read inside a `$(...)` is seen, and a `$(...)` cuts no flag or path off the command that holds it", () => {
  assertPauseRefused([
    [`sleep 30; state="$(gh pr view 5 --json mergeStateStatus -q .mergeStateStatus)"`, "sleep 30", "gh pr view"],
    [`sleep 45; echo "checks: $(gh pr checks 5)"`, "sleep 45", "gh pr checks"],
    ["sleep 30; gh api repos/o/r/commits/$(git rev-parse HEAD)/check-runs", "sleep 30", "gh api"],
    ["sleep 30; gh pr view $(cat url) --json mergeable", "sleep 30", "gh pr view"],
  ]);
});

test("HEY-46: text, a finished run's log and a file path that only looks like a status are not reads of CI", () => {
  for (const command of [
    "sleep 30; gh run view $(cat id) --log",
    "sleep 30; gh run view \"$(cat id)\" --log-failed",
    'git commit -m "Explain the wait \\\nthen more\nsleep 30; gh run list\n"',
    `sleep 30; echo "not run: \\$(gh run list)"`,
    "cat > f <<\\EOF\nsay \"don't\"\nsleep 90\nsay \"it's\"\nEOF",
    "cat > f <<'END-OF-BODY'\nit's\nsleep 45; gh run list\nit's\nEND-OF-BODY",
    "sleep 30; gh api repos/o/r/contents/docs/status.md",
  ]) {
    assert.equal(verdict(command).code, 0, command);
  }
});

test("HEY-46: a long quoted run of digits is judged at once", () => {
  const started = performance.now();
  assert.equal(ciWaitRefusal(`echo "${"7".repeat(80_000)}"`), null);
  assert.ok(performance.now() - started < 2000, "the redirection pattern is not tried again from every digit");
});

test("HEY-46: a commit status is a read of CI", () => {
  assertPauseRefused([
    ["sleep 30; gh api repos/o/r/statuses/abc", "sleep 30", "gh api"],
    ["sleep 30; gh api 'repos/o/r/commits/abc/status?per_page=1'", "sleep 30", "gh api"],
  ]);
});

test("HEY-46: a pause of ten seconds or more before a read is the wait", () => {
  assert.equal(PAUSE_BEFORE_READ_SECONDS, 10);
  assert.equal(ciWaitRefusal("sleep 9.9; gh run list"), null);
  assert.notEqual(ciWaitRefusal("sleep 10s; gh run list"), null);
});

test("HEY-46: the rule the brief carries names the pause before a read, with its threshold", () => {
  assert.ok(END_AT_PUSH.includes(`a pause of ${PAUSE_BEFORE_READ_SECONDS} seconds or more before a read of CI or of the pull request's state`), END_AT_PUSH);
});
