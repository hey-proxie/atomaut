/**
 * The pre-PR review gate: which tool call is the configured review or a commit, and the push or pull request that is refused until the review has run.
 */

// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; nothing here starts a process, so nothing reaches gh, git or the network
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { main, prReviewEvent } from "../hook.ts";

/**
 * The pre-tool-use verdict for one tool call in `directory`.
 * @param directory the ticket directory the run's files are in
 * @param toolName the tool the call uses, as the payload names it
 * @param input the tool's input, as the payload gives it
 */
const gateCall = (directory: string, toolName: string, input: Record<string, unknown>) => main(JSON.stringify({ tool_name: toolName, tool_input: input }), ["pre-tool-use", directory]);
const gateBash = (directory: string, command: string) => gateCall(directory, "Bash", { command });
const review = (directory: string, skill = "a11ign:clean-code-review") => gateCall(directory, "Skill", { skill });

/** A ticket directory whose configured review has already run, so the gate sees a reviewed tree. */
function reviewedDirectory(): string {
  const directory = reviewDirectory();
  review(directory);
  return directory;
}

/** A ticket directory whose copy of `tickets.prReview` names `skill`, as the pool writes it beside the outcome file. */
function reviewDirectory(): string {
  const skill = "a11ign:clean-code-review";
  const directory = temporaryDirectory("ticket-hook-pr-review-");
  writeFileSync(join(directory, "pr-review.json"), `${JSON.stringify(skill)}\n`);
  return directory;
}

test("A11-86: what a tool call is to the gate: the configured skill exactly is a review, and a git command that makes a commit is a commit", () => {
  const skill = "a11ign:clean-code-review";
  assert.equal(prReviewEvent("Skill", { skill }, skill), "review");
  assert.equal(prReviewEvent("Skill", { skill: "/a11ign:clean-code-review" }, skill), "review", "a leading slash names the same skill");
  assert.equal(prReviewEvent("Skill", { skill: "clean-code-review" }, skill), null, "the unprefixed skill is another one");
  for (const command of ["git commit -m x", "git -C /w commit -m x", "git -c user.name=a commit -m x", "git rebase main", "git pull"]) {
    assert.equal(prReviewEvent("Bash", { command }, skill), "commit", command);
  }
  for (const command of ["git --work-tree /w commit -m x", "git -c user.name=\"A B\" commit -m x", "bash -c 'git commit -m x'", "/usr/bin/git -C /w rebase main"]) {
    assert.equal(prReviewEvent("Bash", { command }, skill), "commit", command);
  }
  for (const command of ["git grep commit", "git log --grep=commit", "git push origin b", "git status", "git merge-base main HEAD", "git commit-tree abc"]) {
    assert.equal(prReviewEvent("Bash", { command }, skill), null, command);
  }
});

function assertHeldUntilReview(directory: string, command: string): void {
  const refused = gateBash(directory, command);
  assert.equal(refused.code, 2, command);
  assert.match(refused.say.join("\n"), /run the `a11ign:clean-code-review` skill on your whole diff before you push or open a pull request/);
}

test("A11-86: with tickets.prReview named, a push or a pull request is refused until the skill has run, and allowed after it", () => {
  const directory = reviewDirectory();
  for (const command of ["gh pr create --draft --title t --body b", "node bin.ts pr:open create --draft --body-file f", "git push -u origin b", "git -C /w push origin b"]) {
    assertHeldUntilReview(directory, command);
  }
  assert.equal(review(directory).code, 0, "the review itself is allowed");
  assert.equal(gateBash(directory, "git push -u origin b").code, 0, "POSITIVE CONTROL: after the review, the push is allowed");
  assert.equal(gateBash(directory, "gh pr create --draft --title t --body b").code, 0, "and so is the pull request");
  assert.equal(gateBash(directory, "gh pr view 12").code, 0, "a command the gate does not hold is allowed");
});

test("A11-86: a commit after the review makes the push refused again until a second review, and a commit with its push in one command is refused even after one", () => {
  const directory = reviewDirectory();
  review(directory);
  assert.equal(gateBash(directory, "git commit -m 'fix: x'").code, 0, "the commit is allowed");
  assert.equal(gateBash(directory, "git push -u origin b").code, 2, "the fix was committed after the review, so it is not reviewed");
  review(directory);
  assert.equal(gateBash(directory, "git push -u origin b").code, 0, "POSITIVE CONTROL: the second review covers the last commit");
  assert.equal(gateBash(directory, "git commit -m 'fix: y' && git push origin b").code, 2, "the push would send what no review saw");
});

test("A11-86: only the configured skill counts as the review, and a call another refusal stops is not logged", () => {
  const directory = reviewDirectory();
  for (const skill of ["clean-code-review", "nbl-ui:tool-screenshot", "a11ign:clean-code-review-v2"]) {
    review(directory, skill);
    assert.equal(gateBash(directory, "git push -u origin b").code, 2, `${skill} is not the review`);
  }
  review(directory);
  assert.equal(gateBash(directory, "git commit -m x && gh pr merge 12").code, 2, "refused by the built-in refusals, so nothing is committed or logged");
  assert.equal(gateBash(directory, "git push -u origin b").code, 0, "POSITIVE CONTROL: the review still covers the last commit, which that refused call did not make");
});

test("A11-86: with no copy of tickets.prReview, nothing is gated and no log is made, as before", () => {
  const directory = temporaryDirectory("ticket-hook-no-pr-review-");
  assert.equal(gateBash(directory, "git push -u origin b").code, 0);
  assert.equal(gateBash(directory, "gh pr create --draft --title t --body b").code, 0);
  assert.equal(gateBash(directory, "node bin.ts pr:open create --draft --body-file f").code, 0);
  assert.equal(gateBash(directory, "git commit -m x").code, 0);
  assert.equal(existsSync(join(directory, "pr-review-log")), false, "no log is made when the setting is absent");
});

function assertBrokenReviewFailsClosed(content: string): void {
  const directory = temporaryDirectory("ticket-hook-pr-review-broken-");
  writeFileSync(join(directory, "pr-review.json"), `${content}\n`);
  const pushed = gateBash(directory, "git push -u origin b");
  assert.equal(pushed.code, 2, `${content}: fails closed, since the gate cannot tell what the machine asked for`);
  assert.match(pushed.say.join("\n"), /pr-review\.json (cannot be read|names no skill), so the pre-PR review cannot be checked/);
  assert.equal(gateBash(directory, "gh pr view 12").code, 0, "POSITIVE CONTROL: a command the gate does not hold still runs");
  assert.equal(gateBash(directory, "rm pr-review.json").code, 2, "a worker may not delete the copy it cannot read, which would turn the gate off");
  assert.equal(gateCall(directory, "Write", { file_path: join(directory, "pr-review.json"), content: "x" }).code, 2);
}

test("A11-86: a copy of tickets.prReview that cannot be read or names no skill refuses the pushes and pull requests the gate holds, and keeps its files protected", () => {
  for (const content of ["{not json", "\"\"", "3"]) {
    assertBrokenReviewFailsClosed(content);
  }
});

test("A11-86: a pre-PR review log the gate cannot read refuses the call that needs it, and a call that needs no log still runs", () => {
  const directory = reviewDirectory();
  mkdirSync(join(directory, "pr-review-log"));
  const pushed = gateBash(directory, "git push -u origin b");
  assert.equal(pushed.code, 2);
  assert.match(pushed.say.join("\n"), /pr-review-log cannot be read/);
  assert.equal(gateBash(directory, "gh pr view 12").code, 0, "a call the gate does not hold needs no log");
});

test("A11-86: with tickets.prReview named, no worker may write or name the pre-PR review's files by a command or a file tool; with it absent nothing is refused for them", () => {
  const directory = reviewDirectory();
  assert.equal(gateBash(directory, "echo x > /state/tickets/NBF-1/pr-review-log").code, 2);
  assert.equal(gateBash(directory, "cat pr-review.json").code, 2, "a read by command is refused too");
  assert.equal(gateCall(directory, "Write", { file_path: "/state/tickets/NBF-1/pr-review.json", content: "\"x\"" }).code, 2);
  assert.equal(gateCall(directory, "Edit", { file_path: "/state/tickets/NBF-1/pr-review-log" }).code, 2);
  assert.equal(gateCall(directory, "Write", { file_path: "/state/tickets/NBF-1/outcome.json", content: "{}" }).code, 0, "POSITIVE CONTROL: the outcome file is the worker's");
  const plain = temporaryDirectory("ticket-hook-no-pr-review-marks-");
  assert.equal(gateBash(plain, "echo x > /state/tickets/NBF-1/pr-review-log").code, 0, "with no setting, the files are not the gate's, so nothing is refused for them");
});

test("A11-86: the options git takes before its subcommand do not hide a commit or a push from the gate", () => {
  const directory = reviewedDirectory();
  assert.equal(gateBash(directory, "git --work-tree /w commit -m x").code, 0, "the commit is allowed");
  assert.equal(gateBash(directory, "git --work-tree /w push origin b").code, 2, "and it was logged, so the push is refused");
  review(directory);
  const quoted = gateBash(directory, "git -c user.name=\"A B\" commit -m x");
  assert.equal(quoted.code, 0, "the quoted value does not hide the commit");
  assert.equal(gateBash(directory, "git -c user.name=\"A B\" push origin b").code, 2);
  assert.equal(gateBash(reviewDirectory(), "git --work-tree /w push origin b").code, 2, "a push with an option before it is refused before any review");
});

test("HEY-197: the review gate reads what the shell runs: a command that only mentions a push or a commit is not held or logged", () => {
  const skill = "a11ign:clean-code-review";
  const directory = reviewDirectory();
  assert.equal(gateBash(directory, 'grep -rn "git push" docs').code, 0, "a search for a push is not a push");
  assert.equal(gateBash(directory, "cat > notes.md <<'EOF'\nrun git push when done\nEOF").code, 0, "a heredoc body that says push is not a push");
  assert.equal(prReviewEvent("Bash", { command: 'grep -rn "git commit" .' }, skill), null);
  review(directory);
  assert.equal(gateBash(directory, 'git commit -m "fix: hold git push"').code, 0, "a commit message that says push is a commit");
  assert.equal(gateBash(directory, "git push origin b").code, 2, "POSITIVE CONTROL: the commit was logged, so the push is refused");
  review(directory);
  assert.equal(gateBash(directory, 'gh pr create --draft --title t --body "ran git commit"').code, 0, "a pull request body that mentions a commit commits nothing");
  assert.equal(gateBash(reviewDirectory(), '"git" push origin b').code, 2, "a quoted git word is still a push");
});
