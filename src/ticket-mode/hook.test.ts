// no-token: gh -- the hook decides on text; the one real process is `node` running `bin.ts ticket:hook`, to prove the command a settings file names works
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../lib/tmp-fixture.ts";
import {
  MAX_STOP_REFUSALS, main, prReviewEvent, publishConnectors, publisherSkills, readOutcomeFile,
  stopVerdict, toolVerdict,
} from "./hook.ts";
import { buildCatalog, defaultCatalog } from "../plugins/registry.ts";
import {
  FAKE_READS, SLACK, bash, gateBash, gateCall, review, reviewDir, reviewedDir, stopsOn,
  withConnectors, withDeny,
} from "./hook.test.support.ts";

test("a worker opens a draft and nothing past it: ready, merge, review, reviewers, workflows, force pushes and assumego are refused", () => {
  assert.equal(bash("gh pr create --title t --body b"), 2, "a pull request that is not a draft");
  assert.equal(bash("gh pr create --draft --title t --body b"), 0, "POSITIVE CONTROL: a draft is allowed");
  for (const refused of ["gh pr ready 12", "gh pr merge 12 --squash", "gh pr review 12 --approve", "gh pr edit 12 --add-reviewer x", "gh workflow run ci.yml",
    "git push --force origin b", "git push -f origin b", "git push --force-with-lease", "git push origin +b", "assumego prod"]) {
    assert.equal(bash(refused), 2, refused);
  }
  for (const allowed of ["git push -u origin nbf-1270-refresh", "gh pr view 12", "gh pr edit 12 --body x", "npm test", "git commit -m 'fix: x'"]) {
    assert.equal(bash(allowed), 0, allowed);
  }
});

test("every connector is refused when the machine names none, and so is the skill that announces a pull request", () => {
  assert.equal(toolVerdict("mcp__fake__save_comment", {}).code, 2);
  assert.equal(toolVerdict("mcp__plugin_slack_slack__slack_send_message", {}).code, 2);
  assert.equal(toolVerdict("Skill", { skill: "post-pr-to-slack" }).code, 2);
  assert.equal(toolVerdict("Skill", { skill: "clean-code-review" }).code, 0, "POSITIVE CONTROL: the review the brief asks for is allowed");
  assert.equal(toolVerdict("Skill", { skill: "nbl-ui:tool-screenshot" }).code, 0, "a machine's own screenshot skill is allowed");
  assert.equal(toolVerdict("Edit", { file_path: "/x" }).code, 0);
});

test("a connector tool the machine names is allowed, and every other connector, a write to the same one included, is still refused", () => {
  for (const read of ["mcp__fake__get_issue", "mcp__fake__list_comments", "mcp__fake__search_documentation"]) {
    assert.equal(toolVerdict(read, {}, { connectors: FAKE_READS }).code, 0, read);
  }
  for (const refused of ["mcp__fake__delete_attachment", "mcp__plugin_slack_slack__slack_send_message", "mcp__claude_ai_Gmail__create_draft"]) {
    const verdict = toolVerdict(refused, {}, { connectors: FAKE_READS });
    assert.equal(verdict.code, 2, refused);
    assert.match(verdict.say[0], /tickets\.connectors does not allow/);
  }
});

test("the hook reads the machine's allowed connectors beside the outcome file, and one it cannot read allows none, out loud", () => {
  const reads = JSON.stringify(["^mcp__fake__(get|list)_"]);
  assert.equal(withConnectors(reads, "mcp__fake__get_issue").code, 0);
  assert.equal(withConnectors(reads, "mcp__fake__save_comment").code, 2);
  const broken = withConnectors("{not json", "mcp__fake__get_issue");
  assert.equal(broken.code, 2);
  assert.match(broken.say[0], /could not read .*connectors\.json, so every connector is refused/);
  assert.equal(main(JSON.stringify({ tool_name: "mcp__fake__get_issue", tool_input: {} }), ["pre-tool-use", tmpDir("ticket-hook-none-")]).code, 2,
    "no copy at all: every connector is refused");
});

test("a review run may mark ready the pull requests the person approved, by URL, and nothing else of the person's is lifted", () => {
  const url = "https://github.com/x/app/pull/1";
  const review = (command: string) => toolVerdict("Bash", { command }, { approved: [url] }).code;
  assert.equal(review(`gh pr ready ${url}`), 0);
  assert.equal(review(`gh pr ready ${url}2`), 2, "a pull request whose URL only starts with an approved one");
  assert.equal(review("gh pr ready https://github.com/x/app/pull/7"), 2, "a pull request the person did not approve");
  assert.equal(review("gh pr ready 1"), 2, "a pull request named by number only");
  assert.equal(review(`gh pr ready ${url} --undo`), 2, "turning one back into a draft");
  for (const refused of ["gh pr merge 12 --squash", "gh pr review 12 --approve", "gh pr edit 12 --add-reviewer x", "gh workflow run ci.yml", "git push --force origin x"]) {
    assert.equal(review(refused), 2, refused);
  }
  assert.equal(bash("gh pr ready 12"), 2, "POSITIVE CONTROL: any other run is refused it");
});

test("the hook treats a run as a review run while the pool's review mark is beside its outcome file", () => {
  const dir = tmpDir("ticket-hook-review-");
  const ready = () => main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr ready 5" } }), ["pre-tool-use", dir]).code;
  assert.equal(ready(), 2, "no mark: refused");
  writeFileSync(join(dir, "review-run"), "[]\n");
  assert.equal(ready(), 2, "a mark naming no pull request allows none");
  writeFileSync(join(dir, "review-run"), `${JSON.stringify([{ repo: "app", url: "https://github.com/x/app/pull/5" }])}\n`);
  const named = main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr ready https://github.com/x/app/pull/5" } }), ["pre-tool-use", dir]).code;
  assert.equal(named, 0);
});

test("no worker may write the review mark, by a command or a file tool, since it would lift a refusal", () => {
  assert.equal(bash("echo '[]' > /state/tickets/NBF-1/review-run"), 2);
  assert.equal(toolVerdict("Write", { file_path: "/state/tickets/NBF-1/review-run", content: "[]" }).code, 2);
  assert.equal(toolVerdict("Edit", { file_path: "/state/tickets/NBF-1/review-run.md" }).code, 2);
  assert.equal(toolVerdict("Write", { file_path: "/state/tickets/NBF-1/outcome.json", content: "{}" }).code, 0, "POSITIVE CONTROL: the outcome file is the worker's");
});

test("this machine's own refusals apply after the built-in ones, each with its own reason", () => {
  const deny = JSON.stringify([{ pattern: "\\bnpm\\s+run\\s+(dev|preview)\\b(?!:atomic)", reason: "a fixed port collides with other workers" }]);
  const refused = withDeny(deny, "npm run dev -w packages/ui-netbox");
  assert.equal(refused.code, 2);
  assert.match(refused.say[0], /a fixed port collides with other workers/);
  assert.equal(withDeny(deny, "npm run dev:atomic:standalone").code, 0, "POSITIVE CONTROL: what the rule leaves out is allowed");
  assert.equal(withDeny(deny, "gh pr ready 5").code, 2, "the built-in refusals still apply");
});

test("a copy of the machine's refusals that cannot be read is reported and skipped, and the built-in refusals still apply", () => {
  const ready = withDeny("{not json", "gh pr ready 5");
  assert.equal(ready.code, 2);
  assert.match(ready.say[0], /could not read .*deny\.json, so only the built-in refusals apply/);
  assert.equal(withDeny("{not json", "npm run dev").code, 0);
});

test("A11-152: an outcome written at or before the board's stale mark is no outcome, and a newer one is judged as written", () => {
  const dir = tmpDir("ticket-hook-stale-");
  const outcome = join(dir, "outcome.json");
  writeFileSync(outcome, JSON.stringify({ kind: "needs-human", reason: "which colour?", escalation: "reserved" }));
  utimesSync(outcome, 1000, 1000);
  writeFileSync(join(dir, "outcome-stale-before"), "1000000\n");
  const refused = stopVerdict(dir);
  assert.match(refused.say[0], /write .*outcome\.json before you stop/, "with the words a missing outcome gets");
  assert.equal(refused.code, 2, "the file the run parked on is refused");
  utimesSync(outcome, 2000, 2000);
  assert.equal(stopVerdict(dir).code, 0, "a file newer than the mark is judged as written");
});

test("A11-152: a stale mark it cannot read makes every outcome stale, and the count still bounds the refusal", () => {
  const dir = tmpDir("ticket-hook-stale-garbled-");
  writeFileSync(join(dir, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "r", escalation: "reserved" }));
  writeFileSync(join(dir, "outcome-stale-before"), "not a time");
  assert.deepEqual(Array.from({ length: MAX_STOP_REFUSALS + 1 }, () => stopVerdict(dir).code), [2, 2, 0]);
});

test("A11-152: the stop reads the outcome once, and a read that finds no file is not repeated", () => {
  const dir = tmpDir("ticket-hook-read-once-");
  writeFileSync(join(dir, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "r", escalation: "reserved" }));
  let reads = 0;
  const readOutcome = (path: string) => {
    reads += 1;
    if (reads > 1) throw new Error(`${path} was read again`);
    return null;
  };
  assert.equal(stopVerdict(dir, { readOutcome }).code, 2, "a read that finds no file is a missing outcome");
  assert.equal(reads, 1, "one read");
});

test("A11-152: readOutcomeFile takes the text and the mtime from one open file, and is null only for a file that is not there", () => {
  const dir = tmpDir("ticket-hook-read-file-");
  const path = join(dir, "outcome.json");
  assert.equal(readOutcomeFile(path), null);
  writeFileSync(path, "{}");
  utimesSync(path, 3, 3);
  assert.deepEqual(readOutcomeFile(path), { text: "{}", mtime: 3000 });
});

test("A11-152: a stop holds its stop-active mark while it reads the outcome, and takes the mark off whatever it decides", () => {
  const dir = tmpDir("ticket-hook-active-");
  writeFileSync(join(dir, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "r", escalation: "reserved" }));
  let seen = false;
  const readOutcome = (path: string) => {
    seen = existsSync(join(dir, "stop-active"));
    return readOutcomeFile(path);
  };
  assert.equal(stopVerdict(dir, { readOutcome }).code, 0);
  assert.equal(seen, true, "the mark is there while the outcome is read");
  assert.equal(existsSync(join(dir, "stop-active")), false, "and gone once the stop is judged");
  const empty = tmpDir("ticket-hook-active-none-");
  assert.equal(stopVerdict(empty).code, 2);
  assert.equal(existsSync(join(empty, "stop-active")), false, "a refused stop takes it off too");
});

test("A11-152: a worker may not write the stale mark or the stop hook's own file", () => {
  assert.equal(bash("echo 0 > outcome-stale-before"), 2);
  assert.equal(bash("rm -f stop-active"), 2);
});

test("a stop with no outcome is refused twice in a row, then allowed; an outcome allows it and resets the count", () => {
  const dir = tmpDir("ticket-hook-stop-");
  const verdicts = Array.from({ length: MAX_STOP_REFUSALS + 1 }, () => stopVerdict(dir).code);
  assert.deepEqual(verdicts, [2, 2, 0]);
  writeFileSync(join(dir, "outcome.json"), "{\"kind\":\"needs-human\",\"reason\":\"r\",\"escalation\":\"reserved\"}");
  assert.equal(stopVerdict(dir).code, 0);
  writeFileSync(join(dir, "outcome.json"), "");
  const empty = stopVerdict(dir);
  assert.equal(empty.code, 2, "an empty file is not an outcome the board can read, so it is refused");
  assert.match(empty.say[0], /the file is not JSON/, "and the refusal says why");
});

test("A11-124: a grill writer may end its turn with no outcome while it waits on the person; a quick writer may not, and a mark that names no mode is not grill", () => {
  const grill = tmpDir("ticket-hook-grill-");
  writeFileSync(join(grill, "writer-run"), "{\"mode\":\"grill\"}\n");
  assert.equal(stopVerdict(grill).code, 0, "POSITIVE CONTROL: the grill run's turn ends while it waits for an answer");
  assert.equal(readFileSync(join(grill, "stop-refusals"), "utf8").trim(), "0", "and nothing is counted as a refusal");
  const quick = tmpDir("ticket-hook-quick-");
  writeFileSync(join(quick, "writer-run"), "{\"mode\":\"quick\"}\n");
  assert.equal(stopVerdict(quick).code, 2, "a quick run with no outcome is refused, as before");
  const unnamed = tmpDir("ticket-hook-unnamed-");
  writeFileSync(join(unnamed, "writer-run"), "{}\n");
  assert.equal(stopVerdict(unnamed).code, 2, "a mark that names no mode is not grill");
});

test("A11-129: a grill turn that ends with no outcome records its question beside the outcome file: the payload's last message, else the transcript's last assistant text, else an empty one", () => {
  const dir = tmpDir("ticket-hook-question-");
  writeFileSync(join(dir, "writer-run"), "{\"mode\":\"grill\"}\n");
  const transcript = join(dir, "transcript.jsonl");
  writeFileSync(transcript, [
    JSON.stringify({ type: "user", message: { content: "Read the brief" } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Q1: editable or read-only?" }] } }),
  ].join("\n"));
  const recorded = () => JSON.parse(readFileSync(join(dir, "waiting.json"), "utf8")) as { question: string; at: number };
  assert.equal(main(JSON.stringify({ hook_event_name: "Stop", last_assistant_message: "Q1: editable or read-only?" }), ["stop", dir]).code, 0);
  assert.equal(recorded().question, "Q1: editable or read-only?", "the payload's last message is the question");
  assert.equal(typeof recorded().at, "number", "and when it was recorded");
  assert.equal(main(JSON.stringify({ transcript_path: transcript }), ["stop", dir]).code, 0);
  assert.equal(recorded().question, "Q1: editable or read-only?", "with no message in the payload, the transcript's last assistant text is the question");
  assert.equal(main(JSON.stringify({ transcript_path: join(dir, "no-such.jsonl") }), ["stop", dir]).code, 0);
  assert.equal(recorded().question, "", "with neither, the question is empty, and the board shows its fixed line");
  const quick = tmpDir("ticket-hook-question-quick-");
  writeFileSync(join(quick, "writer-run"), "{\"mode\":\"quick\"}\n");
  assert.equal(main(JSON.stringify({ last_assistant_message: "a question" }), ["stop", quick]).code, 2, "a quick run is refused, as before");
  assert.equal(existsSync(join(quick, "waiting.json")), false, "and no question is recorded for it");
});

test("A11-129: no worker may write a grill run's question or its moved outcome, by a file tool or a command", () => {
  for (const file of ["waiting.json", "asked.json"]) {
    const path = join(tmpDir("ticket-hook-board-file-"), file);
    assert.equal(toolVerdict("Write", { file_path: path }).code, 2, `${file}: a file tool may not write it`);
    assert.equal(toolVerdict("Bash", { command: `echo '{}' > ${path}` }).code, 2, `${file}: a command may not write it`);
  }
  assert.equal(toolVerdict("Write", { file_path: join(tmpDir("ticket-hook-agent-"), "outcome.json") }).code, 0, "CONTROL: the outcome file is the worker's to write");
});

test("A11-118: a ready-pr with `pr` for `prs` is refused at the stop naming prs; the corrected file is allowed and the count is reset", () => {
  const dir = tmpDir("ticket-hook-shape-");
  const outcome = join(dir, "outcome.json");
  writeFileSync(outcome, JSON.stringify({ kind: "ready-pr", pr: "https://github.com/a11ign/control/pull/119", reason: "x" }));
  const refused = stopVerdict(dir);
  assert.equal(refused.code, 2, "POSITIVE: the near miss is refused, so the worker writes the contract's file in the same turn");
  assert.match(refused.say[0], /ready-pr needs prs: \[\{repo, url\}\], you wrote pr/);
  assert.equal(readFileSync(join(dir, "stop-refusals"), "utf8").trim(), "1", "the refusal counts");
  writeFileSync(outcome, JSON.stringify({ kind: "ready-pr", prs: [{ repo: "a11ign/control", url: "https://github.com/a11ign/control/pull/119" }], reason: "x" }));
  assert.equal(stopVerdict(dir).code, 0, "CONTROL: the corrected file is allowed");
  assert.equal(readFileSync(join(dir, "stop-refusals"), "utf8").trim(), "0", "and the count is reset");
});

test("A11-118: each wrong shape is refused with the field it names, and the publish and new-ticket kinds are allowed", () => {
  const named = [
    [{ kind: "needs-human", why: "the question" }, /needs-human needs reason: a string, you wrote why/],
    [{ kind: "wrong-repo" }, /wrong-repo needs where: a string, you wrote no where/],
    [{ kind: "merged" }, /kind "merged" is not one of/],
    [{ kind: "ready-pr", prs: [{ repo: "a11ign/control", link: "https://github.com/a11ign/control/pull/119" }] }, /ready-pr prs\[0\] needs url: a string, you wrote link/],
  ] as const;
  for (const [file, problem] of named) {
    const dir = tmpDir("ticket-hook-kinds-");
    writeFileSync(join(dir, "outcome.json"), JSON.stringify(file));
    const verdict = stopVerdict(dir);
    assert.equal(verdict.code, 2, JSON.stringify(file));
    assert.match(verdict.say[0], problem);
  }
  for (const file of [{ kind: "published" }, { kind: "drafted" }, { kind: "planned" }]) {
    const dir = tmpDir("ticket-hook-kinds-");
    writeFileSync(join(dir, "outcome.json"), JSON.stringify(file));
    assert.equal(stopVerdict(dir).code, 0, `${file.kind} is a kind some run writes, and its file has nothing beyond it`);
  }
});

test("A11-118: a worker that cannot fix its wrong-shape file is let through after the count, and the stop says the file is invalid", () => {
  const verdicts = stopsOn(JSON.stringify({ kind: "ready-pr", prs: "one" }));
  assert.deepEqual(verdicts.map((verdict) => verdict.code), [2, 2, 0]);
  assert.match(verdicts[2].say[0], /2 stops in a row on the same invalid outcome in .*outcome\.json, so this one is allowed and the board hands the run back for a person/);
});

test("A11-118: a near miss the worker never fixes is let through after the count, and the stop says the pool records the pull request it names", () => {
  const verdicts = stopsOn(JSON.stringify({ kind: "ready-pr", pr: "https://github.com/a11ign/control/pull/119" }));
  assert.deepEqual(verdicts.map((verdict) => verdict.code), [2, 2, 0]);
  assert.match(verdicts[2].say[0], /2 stops in a row on the same outcome in .*outcome\.json, which the board can read though it is not in the contract's shape, so this one is allowed and the board records what it reads/);
});

test("HEY-273: the stop is refused for a checked that does not say whether its ticket is finished, and names the field", () => {
  const verdicts = stopsOn(JSON.stringify({ kind: "checked", reason: "r" }));
  assert.deepEqual(verdicts.map((verdict) => verdict.code), [2, 2, 0]);
  assert.match(verdicts[0].say.join("\n"), /checked needs finished: true or false/);
});

test("`stop_hook_active` does not let a stop through: the nbl-ui gates set it, and the outcome would be skipped", () => {
  const dir = tmpDir("ticket-hook-active-");
  assert.equal(main(JSON.stringify({ hook_event_name: "Stop", stop_hook_active: true }), ["stop", dir]).code, 2);
});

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

test("A11-86: with tickets.prReview named, a push or a pull request is refused until the skill has run, and allowed after it", () => {
  const dir = reviewDir();
  for (const command of ["gh pr create --draft --title t --body b", "node bin.ts pr:open create --draft --body-file f", "git push -u origin b", "git -C /w push origin b"]) {
    const refused = gateBash(dir, command);
    assert.equal(refused.code, 2, command);
    assert.match(refused.say.join("\n"), /run the `a11ign:clean-code-review` skill on your whole diff before you push or open a pull request/);
  }
  assert.equal(review(dir).code, 0, "the review itself is allowed");
  assert.equal(gateBash(dir, "git push -u origin b").code, 0, "POSITIVE CONTROL: after the review, the push is allowed");
  assert.equal(gateBash(dir, "gh pr create --draft --title t --body b").code, 0, "and so is the pull request");
  assert.equal(gateBash(dir, "gh pr view 12").code, 0, "a command the gate does not hold is allowed");
});

test("A11-86: a commit after the review makes the push refused again until a second review, and a commit with its push in one command is refused even after one", () => {
  const dir = reviewDir();
  review(dir);
  assert.equal(gateBash(dir, "git commit -m 'fix: x'").code, 0, "the commit is allowed");
  assert.equal(gateBash(dir, "git push -u origin b").code, 2, "the fix was committed after the review, so it is not reviewed");
  review(dir);
  assert.equal(gateBash(dir, "git push -u origin b").code, 0, "POSITIVE CONTROL: the second review covers the last commit");
  assert.equal(gateBash(dir, "git commit -m 'fix: y' && git push origin b").code, 2, "the push would send what no review saw");
});

test("A11-86: only the configured skill counts as the review, and a call another refusal stops is not logged", () => {
  const dir = reviewDir();
  for (const skill of ["clean-code-review", "nbl-ui:tool-screenshot", "a11ign:clean-code-review-v2"]) {
    review(dir, skill);
    assert.equal(gateBash(dir, "git push -u origin b").code, 2, `${skill} is not the review`);
  }
  review(dir);
  assert.equal(gateBash(dir, "git commit -m x && gh pr merge 12").code, 2, "refused by the built-in refusals, so nothing is committed or logged");
  assert.equal(gateBash(dir, "git push -u origin b").code, 0, "POSITIVE CONTROL: the review still covers the last commit, which that refused call did not make");
});

test("A11-86: with no copy of tickets.prReview, nothing is gated and no log is made, as before", () => {
  const dir = tmpDir("ticket-hook-no-pr-review-");
  assert.equal(gateBash(dir, "git push -u origin b").code, 0);
  assert.equal(gateBash(dir, "gh pr create --draft --title t --body b").code, 0);
  assert.equal(gateBash(dir, "node bin.ts pr:open create --draft --body-file f").code, 0);
  assert.equal(gateBash(dir, "git commit -m x").code, 0);
  assert.equal(existsSync(join(dir, "pr-review-log")), false, "no log is made when the setting is absent");
});

test("A11-86: a copy of tickets.prReview that cannot be read or names no skill refuses the pushes and pull requests the gate holds, and keeps its files protected", () => {
  for (const content of ["{not json", "\"\"", "3"]) {
    const dir = tmpDir("ticket-hook-pr-review-broken-");
    writeFileSync(join(dir, "pr-review.json"), `${content}\n`);
    const pushed = gateBash(dir, "git push -u origin b");
    assert.equal(pushed.code, 2, `${content}: fails closed, since the gate cannot tell what the machine asked for`);
    assert.match(pushed.say.join("\n"), /pr-review\.json (cannot be read|names no skill), so the pre-PR review cannot be checked/);
    assert.equal(gateBash(dir, "gh pr view 12").code, 0, "POSITIVE CONTROL: a command the gate does not hold still runs");
    assert.equal(gateBash(dir, "rm pr-review.json").code, 2, "a worker may not delete the copy it cannot read, which would turn the gate off");
    assert.equal(gateCall(dir, "Write", { file_path: join(dir, "pr-review.json"), content: "x" }).code, 2);
  }
});

test("A11-86: a pre-PR review log the gate cannot read refuses the call that needs it, and a call that needs no log still runs", () => {
  const dir = reviewDir();
  mkdirSync(join(dir, "pr-review-log"));
  const pushed = gateBash(dir, "git push -u origin b");
  assert.equal(pushed.code, 2);
  assert.match(pushed.say.join("\n"), /pr-review-log cannot be read/);
  assert.equal(gateBash(dir, "gh pr view 12").code, 0, "a call the gate does not hold needs no log");
});

test("A11-86: with tickets.prReview named, no worker may write or name the pre-PR review's files by a command or a file tool; with it absent nothing is refused for them", () => {
  const dir = reviewDir();
  assert.equal(gateBash(dir, "echo x > /state/tickets/NBF-1/pr-review-log").code, 2);
  assert.equal(gateBash(dir, "cat pr-review.json").code, 2, "a read by command is refused too");
  assert.equal(gateCall(dir, "Write", { file_path: "/state/tickets/NBF-1/pr-review.json", content: "\"x\"" }).code, 2);
  assert.equal(gateCall(dir, "Edit", { file_path: "/state/tickets/NBF-1/pr-review-log" }).code, 2);
  assert.equal(gateCall(dir, "Write", { file_path: "/state/tickets/NBF-1/outcome.json", content: "{}" }).code, 0, "POSITIVE CONTROL: the outcome file is the worker's");
  const plain = tmpDir("ticket-hook-no-pr-review-marks-");
  assert.equal(gateBash(plain, "echo x > /state/tickets/NBF-1/pr-review-log").code, 0, "with no setting, the files are not the gate's, so nothing is refused for them");
});

test("A11-86: the options git takes before its subcommand do not hide a commit or a push from the gate", () => {
  const dir = reviewedDir();
  assert.equal(gateBash(dir, "git --work-tree /w commit -m x").code, 0, "the commit is allowed");
  assert.equal(gateBash(dir, "git --work-tree /w push origin b").code, 2, "and it was logged, so the push is refused");
  review(dir);
  const quoted = gateBash(dir, "git -c user.name=\"A B\" commit -m x");
  assert.equal(quoted.code, 0, "the quoted value does not hide the commit");
  assert.equal(gateBash(dir, "git -c user.name=\"A B\" push origin b").code, 2);
  assert.equal(gateBash(reviewDir(), "git --work-tree /w push origin b").code, 2, "a push with an option before it is refused before any review");
});

test("HEY-197: the review gate reads what the shell runs: a command that only mentions a push or a commit is not held or logged", () => {
  const skill = "a11ign:clean-code-review";
  const dir = reviewDir();
  assert.equal(gateBash(dir, 'grep -rn "git push" docs').code, 0, "a search for a push is not a push");
  assert.equal(gateBash(dir, "cat > notes.md <<'EOF'\nrun git push when done\nEOF").code, 0, "a heredoc body that says push is not a push");
  assert.equal(prReviewEvent("Bash", { command: 'grep -rn "git commit" .' }, skill), null);
  review(dir);
  assert.equal(gateBash(dir, 'git commit -m "fix: hold git push"').code, 0, "a commit message that says push is a commit");
  assert.equal(gateBash(dir, "git push origin b").code, 2, "POSITIVE CONTROL: the commit was logged, so the push is refused");
  review(dir);
  assert.equal(gateBash(dir, 'gh pr create --draft --title t --body "ran git commit"').code, 0, "a pull request body that mentions a commit commits nothing");
  assert.equal(gateBash(reviewDir(), '"git" push origin b').code, 2, "a quoted git word is still a push");
});

test("an unreadable payload or a bad call fails open, out loud", () => {
  const unreadable = main("{not json", ["pre-tool-use", "/x"]);
  assert.equal(unreadable.code, 0);
  assert.match(unreadable.say[0], /ALLOWED/);
  assert.equal(main("{}", ["wrong", "/x"]).code, 0);
});

test("the command a settings file names runs: `node bin.ts ticket:hook pre-tool-use` exits 2 for `gh pr ready`, with the reason on stderr", () => {
  const bin = fileURLToPath(new URL("../bin.ts", import.meta.url));
  const result = spawnSync(process.execPath, [bin, "ticket:hook", "pre-tool-use", "/x"], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr ready 5" } }), encoding: "utf8",
  });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /the person's/);
});

test("HEY-184: no gh stack command is a worker's, `gh stack link` included, since a stack is what GitHub will not auto-merge", () => {
  for (const refused of ["gh stack link https://github.com/o/r/pull/1 https://github.com/o/r/pull/2", "cd r && gh stack link a b", "gh stack push", "gh stack sync", "gh stack merge",
    "gh stack rebase --upstack", "gh stack", "cd r && gh stack submit", "gh extension exec stack push", "gh-stack push", "gh stack link a b; gh stack push",
    "gh extension exec stack link a b", "gh-stack link a b"]) {
    assert.equal(bash(refused), 2, refused);
  }
  assert.match(toolVerdict("Bash", { command: "gh stack link 1 2" }).say[0], /a run's pull request is based on the default branch, and a stack is never opened/);
  assert.equal(bash("gh pr view 12 --json state"), 0, "POSITIVE CONTROL: another gh command is let through");
});

test("a publish run may announce pull requests, with the skill and the connectors its mark names, and nothing else of the person's is lifted", () => {
  const publish = (tool: string, input: Record<string, unknown> = {}) => toolVerdict(tool, input, { publish: [SLACK] }).code;
  assert.equal(publish("Skill", { skill: "post-pr-to-slack" }), 0);
  assert.equal(publish("mcp__plugin_slack_slack__slack_send_message"), 0);
  assert.equal(toolVerdict("Skill", { skill: "post-pr-to-slack" }, { publish: [] }).code, 0, "a publish run whose mark names no connector may still run the skill");
  assert.equal(toolVerdict("Skill", { skill: "post-pr-to-slack" }).code, 2, "POSITIVE CONTROL: any other run is refused it");
  assert.equal(toolVerdict("mcp__plugin_slack_slack__slack_send_message", {}).code, 2, "POSITIVE CONTROL: and the connector");
  assert.equal(publish("mcp__plugin_slack_slack__slack_send_message_draft"), 2, "a connector the mark does not name");
  assert.equal(publish("mcp__claude_ai_Gmail__create_draft"), 2);
  for (const refused of ["gh pr merge 12 --squash", "gh pr review 12 --approve", "git push --force origin b", "gh workflow run ci.yml", "gh pr ready 12"]) {
    assert.equal(publish("Bash", { command: refused }), 2, refused);
  }
});

test("A11-161: the skills only a publish run may run are the catalog's publishers' (`tooling.skills` of each manifest, read as data): every other run is refused them, and a publisher added to the catalog is covered with no change to the hook", () => {
  assert.deepEqual(publisherSkills(defaultCatalog()), ["post-pr-to-slack"], "the bundled slack plugin's skill, from its manifest");
  assert.deepEqual(publisherSkills(buildCatalog({ root: "/none", files: { directories: () => [], text: () => null, isFile: () => false } })), [], "a catalog with no publisher refuses nothing");
  const another = ["post-pr-to-slack", "announce-to-teams"];
  assert.equal(toolVerdict("Skill", { skill: "announce-to-teams" }, { publisherSkills: another }).code, 2, "a second publisher's skill is refused to a run that is no publish run");
  assert.equal(toolVerdict("Skill", { skill: "announce-to-teams" }, { publisherSkills: another, publish: [] }).code, 0, "and allowed to the publish run");
  assert.equal(toolVerdict("Skill", { skill: "announce-to-teams" }, { publisherSkills: ["post-pr-to-slack"] }).code, 0, "a skill no publisher declares is not the hook's to refuse");
  assert.match(toolVerdict("Skill", { skill: "plugin:post-pr-to-slack" }).say[0], /the plugin:post-pr-to-slack skill is refused: announcing a pull request is the person's/, "a skill under a plugin's prefix is refused as it was");
});

test("the hook treats a run as a publish run while the board's publish mark is beside its outcome file, and an unreadable mark lifts nothing", () => {
  const dir = tmpDir("ticket-hook-publish-");
  const call = (tool_name: string, tool_input: Record<string, unknown> = {}) => main(JSON.stringify({ tool_name, tool_input }), ["pre-tool-use", dir]).code;
  assert.equal(publishConnectors(dir), null);
  assert.equal(call("Skill", { skill: "post-pr-to-slack" }), 2, "no mark: refused");
  writeFileSync(join(dir, "publish-run"), "not json");
  assert.equal(call("Skill", { skill: "post-pr-to-slack" }), 2, "a mark it cannot read lifts nothing");
  writeFileSync(join(dir, "publish-run"), `${JSON.stringify({ connectors: [SLACK.source] })}\n`);
  assert.equal(call("Skill", { skill: "post-pr-to-slack" }), 0);
  assert.equal(call("mcp__plugin_slack_slack__slack_send_message"), 0);
});

test("no worker may write the publish mark, by a command or a file tool, since it would lift a refusal", () => {
  assert.equal(bash("echo '{}' > /state/tickets/NBF-1/publish-run"), 2);
  assert.equal(toolVerdict("Write", { file_path: "/state/tickets/NBF-1/publish-run", content: "{}" }).code, 2);
  assert.equal(toolVerdict("Write", { file_path: "/state/tickets/publish/p1/published.json", content: "{}" }).code, 0, "POSITIVE CONTROL: the links file is the run's");
});

test("a drafts-off run may open a ready pull request and a drafts-on run may not: the ready mark decides it, and no worker can write it", () => {
  const ready = (command: string) => toolVerdict("Bash", { command }, { ready: true }).code;
  assert.equal(bash("gh pr create --title t --body b"), 2, "POSITIVE CONTROL: drafts on refuses a pull request that is not a draft");
  assert.equal(ready("gh pr create --title t --body b"), 0, "a ready run may open one");
  assert.equal(ready("gh pr create --draft --title t --body b"), 0, "and a draft");
  // A run's pull request is based on the default branch (HEY-184): a stack is what GitHub will not auto-merge.
  assert.equal(ready("gh pr create --base nbf-1-fit --title t --body b"), 2, "a ready pull request based on another run's branch is refused");
  assert.equal(bash("gh pr create --base nbf-1-fit --draft --title t --body b"), 2, "and a draft one on a drafts-on machine");
  assert.equal(bash("gh pr create --base main --draft --title t --body b"), 0, "POSITIVE CONTROL: a draft based on the default branch");
  assert.equal(ready("gh pr create --title t --body b"), 0, "and one with no base, which GitHub puts on the default branch");
  assert.equal(ready("gh pr ready 12"), 2, "a pull request named by number is none the hook can tie to the run, so it is still refused");
  assert.equal(toolVerdict("Write", { file_path: "/state/tickets/NBF-1/ready-run", content: "\n" }).code, 2, "no worker writes the ready mark with a file tool");
  assert.equal(bash("touch /state/tickets/NBF-1/ready-run"), 2, "no worker writes the ready mark with a command");
});

