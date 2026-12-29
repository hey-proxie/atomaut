/** module: the hook's refusal of a change to a released or taken file (HEY-595). */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { commit, repositories } from "../file-release/repository-fixture.test.support.ts";
import { main, toolVerdict } from "../hook.ts";
import { releasedRefusal } from "./released-files.ts";
import type { MarkedPath } from "./released-files.types.ts";

const SEND = "git push origin HEAD";

/** A ticket folder beside the worktrees of `run`, with a mark of `paths`, less the files of `except`. */
function marked(run: string, paths: MarkedPath[], except: string[] = []) {
  const folder = dirname(run);
  const ticketDirectory = join(folder, "..", "ticket");
  mkdirSync(ticketDirectory, { recursive: true });
  writeFileSync(join(ticketDirectory, "released-files.json"), JSON.stringify({ folder, branch: "admin/a11-1", paths, except }));
  const call = (tool: string, input: Record<string, unknown>) => releasedRefusal({ ticketDirectory, tool, input, cwd: run, git: (directory, arguments_) => fixtureGit(directory, ...arguments_) });
  return { ticketDirectory, call, bash: (command: string) => call("Bash", { command }) };
}

const TAKEN = [{ path: "repo:session.ts", key: "A11-2", pull: "290" }];

test("HEY-595: each file tool is refused on a marked path, naming who has it, and allowed on another", () => {
  const { run } = repositories();
  const { call } = marked(run, TAKEN);
  for (const tool of ["Edit", "Write", "MultiEdit"]) assert.match(call(tool, { file_path: join(run, "session.ts") }) ?? "", /repo:session\.ts is with A11-2 #290.*"file":"repo:session\.ts"/s, tool);
  assert.match(call("NotebookEdit", { notebook_path: join(run, "session.ts") }) ?? "", /A11-2/);
  assert.equal(call("Edit", { file_path: join(run, "other.ts") }), null);
  assert.equal(call("Read", { file_path: join(run, "session.ts") }), null);
});

test("HEY-595: a path given up with no holder says the board gives it back; a folder covers its files but those the run holds", () => {
  const { run } = repositories();
  const { call } = marked(run, [{ path: "repo:src/" }], ["repo:src/mine.ts"]);
  assert.match(call("Edit", { file_path: join(run, "src/a.ts") }) ?? "", /gives it back on its next pass, so try again/);
  assert.equal(call("Edit", { file_path: join(run, "src/mine.ts") }), null);
  assert.equal(call("Edit", { file_path: join(run, "outside.ts") }), null, "a folder covers only what is in it");
  const whole = marked(run, [{ path: "repo:" }]);
  assert.notEqual(whole.call("Edit", { file_path: join(run, "x.ts") }), null);
  assert.equal(marked(run, [{ path: "repo:" }], ["repo:mine.ts"]).bash("sed -i s/a/b/ mine.ts"), null);
});

test("HEY-595: a Bash write the text shows is refused, a read is not", () => {
  const { run } = repositories();
  const { bash } = marked(run, TAKEN);
  for (const command of ["echo x > session.ts", "tee session.ts < a", "cp a session.ts", "sed -i s/one/two/ session.ts", "cd .. && echo x >> repo/session.ts", "sed -i -e s/one/two/ session.ts", "mv session.ts gone.ts"]) assert.notEqual(bash(command), null, command);
  for (const command of ["cat session.ts", "grep one session.ts", "echo x > other.ts", "sed -n 1p session.ts", "cp session.ts /tmp/copy.ts", "sed -i s/one/two/ other.ts", "cd /tmp && echo x > session.ts"]) assert.equal(bash(command), null, command);
});

test("HEY-595: a push that sends a change to a marked path is refused, and one that does not is let through", () => {
  const { run } = repositories();
  const { bash } = marked(run, TAKEN);
  commit(run, "other.ts", "x\n");
  assert.equal(bash(SEND), null);
  commit(run, "session.ts", "two\n");
  assert.match(bash(SEND) ?? "", /repo:session\.ts is with A11-2/);
  fixtureGit(run, "push", "-q", "origin", "HEAD:admin/a11-1");
  assert.equal(bash(SEND), null, "what the remote holds is not sent again");
});

test("HEY-595: a merge of main that brings in the holder's change is not the run's own, and a commit chained before the push counts", () => {
  const { run, other } = repositories();
  const { bash } = marked(run, TAKEN);
  commit(run, "other.ts", "x\n");
  commit(other, "session.ts", "theirs\n");
  fixtureGit(other, "push", "-q", "origin", "HEAD:main");
  fixtureGit(run, "fetch", "-q", "origin");
  fixtureGit(run, "merge", "-q", "--no-ff", "-m", "merge", "origin/main");
  assert.equal(bash(SEND), null);
  writeFileSync(join(run, "session.ts"), "mine\n");
  assert.notEqual(bash(`git commit -am x && ${SEND}`), null);
});

test("HEY-595: the PreToolUse hook refuses the edit", () => {
  const { run } = repositories();
  const { ticketDirectory } = marked(run, TAKEN);
  const payload = JSON.stringify({ tool_name: "Edit", tool_input: { file_path: join(run, "session.ts") }, cwd: run });
  assert.equal(main(payload, ["pre-tool-use", ticketDirectory]).code, 2);
});

test("HEY-595: no worker may write the mark itself", () => {
  const { run } = repositories();
  const { ticketDirectory } = marked(run, TAKEN);
  const file = join(ticketDirectory, "released-files.json");
  assert.equal(toolVerdict("Write", { file_path: file }).code, 2);
  assert.equal(toolVerdict("Bash", { command: `echo '{}' > ${file}` }).code, 2);
});
