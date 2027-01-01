/**
 * HEY-678: the gate by content, on a real repository: what a review saw still counts after a commit, a clean merge and a release note, and not after a change.
 */
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { main } from "../../hook.ts";
import type { HookResult } from "../refusal.types.ts";

const SKILL = "a11ign:clean-code-review";
const LINES = Array.from({ length: 30 }, (_, at) => `line ${at}`);

const put = (folder: string, path: string, lines: readonly string[]): void => {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), `${lines.join("\n")}\n`);
};
const withLine = (at: number, text: string): string[] => LINES.map((line, index) => (index === at ? text : line));

const assertRefused = (verdict: HookResult, named: RegExp) => {
  assert.equal(verdict.code, 2, verdict.say.join("\n"));
  assert.match(verdict.say.join("\n"), named);
};

const assertRefusedUntilReviewed = (path: string, lines: readonly string[]) => {
  const it = reviewed();
  it.write(path, lines);
  it.commit("fix: more");
  assertRefused(it.bash("git push origin work"), new RegExp(`these files are not as it last reviewed them: ${path.replace(".", String.raw`\.`)} `));
  it.review();
  assert.equal(it.bash("git push origin work").code, 0, `POSITIVE CONTROL: ${path} passes once reviewed`);
};

/** A run whose one changed line has been committed, reviewed and pushable. */
function reviewed() {
  const it = run();
  it.write("app.ts", withLine(20, "mine"));
  it.commit("fix: mine");
  it.review();
  return it;
}

/** A run with one checkout on a branch of its own, `main` standing for the default branch on the remote. */
function run() {
  const root = temporaryDirectory("review-content-");
  const ticket = join(root, "tickets", "HEY-1");
  const checkout = join(root, "trees", "HEY-1", "web");
  mkdirSync(ticket, { recursive: true });
  mkdirSync(checkout, { recursive: true });
  writeFileSync(join(ticket, "pr-review.json"), `${JSON.stringify(SKILL)}\n`);
  writeFileSync(join(ticket, "search-roots.json"), JSON.stringify({ worktreeRoot: join(root, "trees") }));
  const git = (...commandArguments: string[]) => fixtureGit(checkout, ...commandArguments);
  const commit = (message: string) => { git("add", "--all"); git("commit", "--quiet", "--message", message); };
  const publishMain = () => git("update-ref", "refs/remotes/origin/main", "main");
  git("init", "--quiet", "--initial-branch=main");
  put(checkout, "app.ts", LINES);
  put(checkout, "skills/review/SKILL.md", LINES);
  commit("base");
  publishMain();
  git("checkout", "--quiet", "-b", "work");
  const call = (toolName: string, input: Record<string, unknown>) => main(JSON.stringify({ tool_name: toolName, tool_input: input, cwd: checkout }), ["pre-tool-use", ticket]);
  return {
    ticket, checkout, git, commit, publishMain,
    review: () => call("Skill", { skill: SKILL }),
    bash: (command: string) => call("Bash", { command }),
    write: (path: string, lines: readonly string[]) => put(checkout, path, lines),
  };
}

test("HEY-678: a push of reviewed content passes after a clean merge of main, an acceptance file, a changeset and a page under docs", () => {
  const it = reviewed();
  it.git("checkout", "--quiet", "main");
  it.write("app.ts", ["added above", ...LINES]);
  it.write("other.ts", LINES);
  it.commit("main moves");
  it.publishMain();
  it.git("checkout", "--quiet", "work");
  it.git("merge", "--quiet", "--no-edit", "main");
  for (const path of [".acceptance/work.md", ".changeset/note.md", "docs/guide/page.md"]) it.write(path, ["text"]);
  it.commit("docs: paperwork");
  assert.equal(it.bash("git commit -m x --allow-empty").code, 0);
  assert.equal(it.bash("git push origin work").code, 0, "the last event is a commit, and everything it sends was reviewed");
  assert.equal(it.bash("gh pr create --draft --title t --body b").code, 0);
});

test("HEY-678: a changed line, a new file, a changed skill file and a removed change are each refused, and named", () => {
  for (const [path, lines] of [["app.ts", withLine(20, "other")], ["app.ts", withLine(20, "  mine")], ["new.ts", LINES], ["skills/review/SKILL.md", withLine(1, "changed")], ["app.ts", LINES]] as const) assertRefusedUntilReviewed(path, lines);
});

test("HEY-678: a conflict's resolution is refused", () => {
  const it = reviewed();
  it.git("checkout", "--quiet", "main");
  it.write("app.ts", withLine(20, "theirs"));
  it.commit("main moves");
  it.publishMain();
  it.git("checkout", "--quiet", "work");
  assert.throws(() => it.git("merge", "--quiet", "--no-edit", "main"), "the merge conflicts");
  it.write("app.ts", withLine(20, "mine"));
  it.commit("merge");
  assertRefused(it.bash("git push origin work"), /app\.ts/);
});

test("HEY-678: a change reviewed before it was committed passes, and a file only the review's tree held does not loop the gate", () => {
  const it = run();
  it.write("app.ts", withLine(2, "mine"));
  it.write("scratch.txt", ["notes"]);
  it.review();
  it.git("add", "app.ts");
  it.git("commit", "--quiet", "--message", "fix: mine");
  assert.equal(it.bash("git push -u origin work 2>&1 | tail -3").code, 0);
});

test("HEY-678: a push of another branch or from elsewhere is judged by the log, as before", () => {
  const it = reviewed();
  it.bash("git commit -m x");
  const elsewhere = ["git -C /elsewhere push", 'git -C "$OTHER" push', 'cd "$OTHER" && git push', "git -C vendor push", "git --git-dir=/elsewhere/.git push"];
  const moved = ["git switch other && git push", "git reset --hard HEAD~1 && git push", "git branch -f work other && git push origin work", "git -c push.default=matching push"];
  for (const command of ["git push origin other", "git push --all", ...elsewhere, ...moved]) {
    assertRefused(it.bash(command), /it has not run since your last commit/);
  }
});

test("HEY-678: a git failure asks for the review", () => {
  const it = reviewed();
  it.git("update-ref", "-d", "refs/remotes/origin/main");
  it.bash("git commit -m x");
  assertRefused(it.bash("git push origin work"), /it has not run since your last commit/);
  it.review();
  assert.equal(it.bash("git push origin work").code, 0);
});

test("HEY-678: a later review is told what changed since the last, or that nothing did", () => {
  const it = run();
  it.write("app.ts", withLine(2, "mine"));
  it.write("more.ts", LINES);
  it.commit("feat: both");
  assert.equal(it.review().context, undefined, "the first review is of the whole diff");
  assert.match(it.review().context ?? "", /nothing changed since your last review/);
  it.write("app.ts", withLine(2, "fixed"));
  const { context = "" } = it.review();
  assert.match(context, /app\.ts in .*read `git -C .* diff [0-9a-f]{40} [0-9a-f]{40} -- app\.ts`/);
  assert.match(context, /callers/);
  assert.doesNotMatch(context, /more\.ts/);
  rmSync(join(it.checkout, "more.ts"));
  assert.match(it.review().context ?? "", /more\.ts/, "a file whose change is gone is read again");
});

test("HEY-678: a later review's diff shows an untracked file the last one saw or did not", () => {
  const it = run();
  it.write("seen.ts", ["first"]);
  it.review();
  it.write("seen.ts", ["second"]);
  it.write("added.ts", ["added"]);
  const [, command = ""] = /read `git -C \S+ (diff [^`]+)`/.exec(it.review().context ?? "") ?? [];
  const shown = it.git(...command.split(" "));
  assert.match(shown, /-first\n\+second/);
  assert.match(shown, /\+added/);
});

test("HEY-678: the same lines added at another place in an unchanged file are refused", () => {
  const twice = ["a() {", "  one();", "  two();", "  three();", "}", "b() {", "  one();", "  two();", "  three();", "}"];
  const it = run();
  it.git("checkout", "--quiet", "main");
  it.write("twin.ts", twice);
  it.commit("twins");
  it.publishMain();
  it.git("checkout", "--quiet", "-B", "work");
  it.write("twin.ts", twice.toSpliced(3, 0, "  exit();"));
  it.commit("feat: exit");
  it.review();
  it.write("twin.ts", twice.toSpliced(8, 0, "  exit();"));
  it.commit("fix: move it");
  assertRefused(it.bash("git push origin work"), /twin\.ts/);
});

test("HEY-678: a diff of more files than the gate compares is judged by the log", () => {
  const it = run();
  for (let at = 0; at <= 150; at += 1) it.write(`many/${at}.ts`, ["x"]);
  it.commit("feat: many");
  it.review();
  assert.equal(it.bash("git push origin work").code, 0);
  it.bash("git commit -m x");
  assertRefused(it.bash("git push origin work"), /it has not run since your last commit/);
});
