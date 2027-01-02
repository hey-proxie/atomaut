/**
 * library: a run with one checkout on a branch of its own and the pre-PR review named, for the gate's tests on a real repository. It is built once in a test
 * file and copied for each test, so that a test starts only the programs of what it does.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { fixtureGit } from "../../../lib/git/git-fixture.ts";
import { copiedRepository } from "../../../lib/test-runs/copied-repository-fixture.ts";
import { main } from "../../hook.ts";
import type { HookResult } from "../refusal.types.ts";
import type { Paths, ReviewedRun } from "./review-content-fixture.types.ts";

const SKILL = "a11ign:clean-code-review";
export const LINES: readonly string[] = Array.from({ length: 30 }, (_, at) => `line ${at}`);

/** `LINES` with the line at `at` replaced by `text`. */
export const withLine = (at: number, text: string): string[] => LINES.map((line, index) => (index === at ? text : line));

/** That `verdict` refuses the call, saying what `named` matches. */
export function assertRefused(verdict: HookResult, named: RegExp): void {
  assert.equal(verdict.code, 2, verdict.say.join("\n"));
  assert.match(verdict.say.join("\n"), named);
}

const put = (folder: string, path: string, lines: readonly string[]): void => {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), `${lines.join("\n")}\n`);
};

const template = copiedRepository<Paths>("review-content-", (root) => {
  const ticket = join(root, "tickets", "HEY-1");
  const checkout = join(root, "trees", "HEY-1", "web");
  mkdirSync(ticket, { recursive: true });
  mkdirSync(checkout, { recursive: true });
  writeFileSync(join(ticket, "pr-review.json"), `${JSON.stringify(SKILL)}\n`);
  writeFileSync(join(ticket, "search-roots.json"), JSON.stringify({ worktreeRoot: join(root, "trees") }));
  build(checkout);
  return { ticket, checkout };
});

/** In `checkout`: the base commit on `main`, which stands for the default branch on the remote too, and the branch `work` from it. */
function build(checkout: string): void {
  fixtureGit(checkout, "init", "--quiet", "--initial-branch=main");
  put(checkout, "app.ts", LINES);
  put(checkout, "skills/review/SKILL.md", LINES);
  fixtureGit(checkout, "add", "--all");
  fixtureGit(checkout, "commit", "--quiet", "--message", "base");
  fixtureGit(checkout, "update-ref", "refs/remotes/origin/main", "main");
  fixtureGit(checkout, "checkout", "--quiet", "-b", "work");
}

/** A run whose one changed line has been committed and reviewed. */
export function reviewed(): ReviewedRun {
  const it = run();
  it.write("app.ts", withLine(20, "mine"));
  it.commit("fix: mine");
  it.review();
  return it;
}

/** A fresh copy of the run. */
export function run(): ReviewedRun {
  const { ticket, checkout } = template();
  const git = (...commandArguments: string[]): string => fixtureGit(checkout, ...commandArguments);
  const call = callsOf(ticket, checkout);
  return {
    checkout, git, write: (path, lines) => put(checkout, path, lines),
    commit: (message) => { git("add", "--all"); git("commit", "--quiet", "--message", message); },
    publishMain: () => { git("update-ref", "refs/remotes/origin/main", "main"); },
    review: () => call("Skill", { skill: SKILL }),
    bash: (command) => call("Bash", { command }),
  };
}

/** A call of a tool by its name and input, as the worker of the run in `ticket` makes it in `checkout`. */
const callsOf = (ticket: string, checkout: string) => (toolName: string, input: Record<string, unknown>): HookResult =>
  main(JSON.stringify({ tool_name: toolName, tool_input: input, cwd: checkout }), ["pre-tool-use", ticket]);
