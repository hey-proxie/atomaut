/**
 * Split out of `src/ticket-mode/hook.test.ts` (part 3) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { main, toolVerdict } from "./hook.ts";
import { OPENED_FILE, READY_FILE } from "./worker-files.ts";
import { LOCAL_REVIEW_FILE, LOCAL_REVIEW_RECORD_FILE } from "./local-review-record.ts";

import { bash } from "./hook.test.support.ts";

test("A11-550: the hook records no address from a creating command whose output has no line of its own for it, and says so; it records the real one when the line is there", () => {
  const dir = tmpDir("ticket-opened-");
  const created = (stdout: string) => main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "pr:open create --title t --body-file b.md" }, tool_response: { stdout } }), ["post-tool-use", dir]);
  const recorded = () => (existsSync(join(dir, OPENED_FILE)) ? readFileSync(join(dir, OPENED_FILE), "utf8") : "");
  const cut = created(`ticket:serve: https://github.com/x/nbl-ui-netbox/pull/1: started\n`.repeat(10));
  assert.equal(cut.code, 0, "the command is not undone");
  assert.match(cut.say.join("\n"), /^ticket:hook: a command that creates a pull request ran, but its address is not on a line of its own in what it printed .*name it in your outcome$/);
  assert.equal(recorded(), "", "and the fixture address in the log is not recorded");
  assert.deepEqual(created("https://github.com/a11ign/agent-org/pull/2191\n"), { code: 0, say: [] });
  assert.equal(recorded(), `{"repo":"a11ign/agent-org","url":"https://github.com/a11ign/agent-org/pull/2191"}\n`);
  const other = main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr view 60" }, tool_response: { stdout: "no address" } }), ["post-tool-use", dir]);
  assert.deepEqual(other, { code: 0, say: [] }, "a command that creates none says nothing");
});

test("A11-358: the hook says when the record of the pull requests a run opened cannot be read whole, and marks nothing ready by an address it did not read", () => {
  const dir = tmpDir("ticket-opened-");
  const url = "https://github.com/a11ign/toolchain/pull/60";
  writeFileSync(join(dir, READY_FILE), "\n");
  writeFileSync(join(dir, OPENED_FILE), `{"repo":"a11ign/toolchain","url":"${url}"}\n{torn\n`);
  const answer = main(JSON.stringify({ tool_name: "Bash", tool_input: { command: `gh pr ready ${url}` } }), ["pre-tool-use", dir]);
  assert.equal(answer.code, 0, "the address it did read is the run's");
  assert.match(answer.say.join("\n"), /ticket:hook: 1 of 2 lines of opened-pulls\.jsonl are not a pull request, so only the pull requests it did read may be marked ready by URL\./);
  const other = main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr ready https://github.com/a11ign/lab/pull/159" } }), ["pre-tool-use", dir]);
  assert.equal(other.code, 2, "one it did not read is refused");
});

test("A11-440: the local review's mark and its record are not a worker's to write, and the command that writes the record is the worker's to run", () => {
  const dir = tmpDir("ticket-hook-local-review-");
  const call = (tool_name: string, tool_input: Record<string, unknown> = {}) => main(JSON.stringify({ tool_name, tool_input }), ["pre-tool-use", dir]).code;
  assert.equal(call("Write", { file_path: join(dir, LOCAL_REVIEW_RECORD_FILE) }), 2, "a worker may not write the record");
  assert.equal(bash(`echo '{}' > ${dir}/${LOCAL_REVIEW_RECORD_FILE}`), 2);
  assert.equal(bash(`rm ${dir}/${LOCAL_REVIEW_FILE}`), 2, "nor lift the check by removing the mark");
  assert.equal(bash("atomaut ticket:review-local --base main"), 0, "POSITIVE CONTROL: running the review is allowed");
});

test("HEY-184: a pull request is based on the repository's default branch, read in the worker's tree: a create or an edit onto another branch is refused, with what to do", () => {
  const develop = { defaultBranch: () => "develop" };
  const verdict = (command: string, options: { defaultBranch?: () => string } = {}) => toolVerdict("Bash", { command }, { ready: true, ...options });
  for (const refused of ["gh pr create --base other --title t", "gh pr create --draft -B other", "gh pr create --base=other", "gh pr create -Bother", "gh pr edit 12 --base other", "gh pr edit 12 -B other",
    "git push origin x && gh pr create --base 'other' --title t", "gh pr create --title \"a b\" --base \"other\""]) {
    assert.equal(verdict(refused).code, 2, refused);
  }
  assert.match(verdict("gh pr create --base other").say[0], /based on the default branch `main`, not `other`.*git fetch origin && git rebase origin\/main.*waitingOn/);
  for (const allowed of ["gh pr create --base main --title t", "gh pr create --title t", "gh pr edit 12 --title t", "gh pr edit 12 --base main", "git log --base other"]) {
    assert.equal(verdict(allowed).code, 0, allowed);
  }
  assert.equal(verdict("gh pr create --base develop", develop).code, 0, "a repository whose default branch is develop opens on it");
  assert.match(verdict("gh pr create --base main", develop).say[0], /default branch `develop`, not `main`/);
  assert.equal(verdict("gh pr create --title \"fix --base other\" --body 'say --base x'").code, 0, "a flag inside a quoted title or body is no flag");
});
