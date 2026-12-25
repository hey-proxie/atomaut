/**
 * What the hook refuses a worker's tool call for: a command or a connector the machine does not allow, this machine's own refusals, the marks and records a worker may not write, and the gh stack commands.
 */

// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; the one real process is `node` running `bin.ts ticket:hook`, to prove the command a settings file names works
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { main, toolVerdict } from "../hook.ts";
import { PROTECTED_FILE, defaultBinDirectory, protectedPaths } from "../worker-files/worker-files.ts";
import { LOCAL_REVIEW_FILE, LOCAL_REVIEW_RECORD_FILE } from "../pull-opening/local-review-record.ts";
import { bash, FAKE_READS } from "./tool-call-fixture.ts";
import assert from "node:assert/strict";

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

function assertConnectorRefused(refused: string): void {
  const verdict = toolVerdict(refused, {}, { connectors: FAKE_READS });
  assert.equal(verdict.code, 2, refused);
  assert.match(verdict.say[0], /tickets\.connectors does not allow/);
}

test("a connector tool the machine names is allowed, and every other connector, a write to the same one included, is still refused", () => {
  for (const read of ["mcp__fake__get_issue", "mcp__fake__list_comments", "mcp__fake__search_documentation"]) {
    assert.equal(toolVerdict(read, {}, { connectors: FAKE_READS }).code, 0, read);
  }
  for (const refused of ["mcp__fake__delete_attachment", "mcp__plugin_slack_slack__slack_send_message", "mcp__claude_ai_Gmail__create_draft"]) {
    assertConnectorRefused(refused);
  }
});

/** A pre-tool-use call for `tool` in a ticket directory holding `connectors` as its copy of the machine's allowed connectors. */
function withConnectors(connectors: string, tool: string) {
  const directory = tmpDir("ticket-hook-connectors-");
  writeFileSync(join(directory, "connectors.json"), connectors);
  return main(JSON.stringify({ tool_name: tool, tool_input: {} }), ["pre-tool-use", directory]);
}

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

/**
 * A pre-tool-use call for `command` in a ticket directory holding `deny` as its copy of the machine's refusals.
 * The pool writes the protected list beside every run's outcome file, so a run's directory always has one.
 * @param deny the machine's refusals, as the copy in the ticket directory holds them
 * @param command the shell command the call runs
 */
function withDeny(deny: string, command: string) {
  const directory = tmpDir("ticket-hook-deny-");
  writeFileSync(join(directory, "deny.json"), deny);
  const fallback = protectedPaths(defaultBinDirectory(homedir()));
  writeFileSync(join(directory, PROTECTED_FILE), JSON.stringify(fallback));
  return main(JSON.stringify({ tool_name: "Bash", tool_input: { command } }), ["pre-tool-use", directory]);
}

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
  const directory = tmpDir("ticket-hook-review-");
  const ready = () => main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr ready 5" } }), ["pre-tool-use", directory]).code;
  assert.equal(ready(), 2, "no mark: refused");
  writeFileSync(join(directory, "review-run"), "[]\n");
  assert.equal(ready(), 2, "a mark naming no pull request allows none");
  writeFileSync(join(directory, "review-run"), `${JSON.stringify([{ repo: "app", url: "https://github.com/x/app/pull/5" }])}\n`);
  const named = main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr ready https://github.com/x/app/pull/5" } }), ["pre-tool-use", directory]).code;
  assert.equal(named, 0);
});

test("no worker may write the review mark, by a command or a file tool, since it would lift a refusal", () => {
  assert.equal(bash("echo '[]' > /state/tickets/NBF-1/review-run"), 2);
  assert.equal(toolVerdict("Write", { file_path: "/state/tickets/NBF-1/review-run", content: "[]" }).code, 2);
  assert.equal(toolVerdict("Edit", { file_path: "/state/tickets/NBF-1/review-run.md" }).code, 2);
  assert.equal(toolVerdict("Write", { file_path: "/state/tickets/NBF-1/outcome.json", content: "{}" }).code, 0, "POSITIVE CONTROL: the outcome file is the worker's");
});

test("this machine's own refusals apply after the built-in ones, each with its own reason", () => {
  const deny = JSON.stringify([{ pattern: String.raw`\bnpm\s+run\s+(dev|preview)\b(?!:atomic)`, reason: "a fixed port collides with other workers" }]);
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

test("an unreadable payload or a bad call fails open, out loud", () => {
  const unreadable = main("{not json", ["pre-tool-use", "/x"]);
  assert.equal(unreadable.code, 0);
  assert.match(unreadable.say[0], /ALLOWED/);
  assert.equal(main("{}", ["wrong", "/x"]).code, 0);
});

test("the command a settings file names runs: `node bin.ts ticket:hook pre-tool-use` exits 2 for `gh pr ready`, with the reason on stderr", () => {
  const bin = fileURLToPath(new URL("../../bin.ts", import.meta.url));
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

test("A11-440: the local review's mark and its record are not a worker's to write, and the command that writes the record is the worker's to run", () => {
  const directory = tmpDir("ticket-hook-local-review-");
  const call = (tool_name: string, tool_input: Record<string, unknown> = {}) => main(JSON.stringify({ tool_name, tool_input }), ["pre-tool-use", directory]).code;
  assert.equal(call("Write", { file_path: join(directory, LOCAL_REVIEW_RECORD_FILE) }), 2, "a worker may not write the record");
  assert.equal(bash(`echo '{}' > ${directory}/${LOCAL_REVIEW_RECORD_FILE}`), 2);
  assert.equal(bash(`rm ${directory}/${LOCAL_REVIEW_FILE}`), 2, "nor lift the check by removing the mark");
  assert.equal(bash("atomaut ticket:review-local --base main"), 0, "POSITIVE CONTROL: running the review is allowed");
});
