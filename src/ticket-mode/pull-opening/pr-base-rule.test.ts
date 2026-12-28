import assert from "node:assert/strict";
import { test } from "node:test";

import { baseRefusal, commandBaseRefusal, defaultBranchFrom, defaultBranchOf, namedBaseOf } from "./pr-base-rule.ts";

const onMain = (): string => "main";

test("HEY-184: the default branch is what origin/HEAD names, else main, and an unreadable HEAD accepts only main", () => {
  assert.equal(defaultBranchFrom("origin/develop\n"), "develop");
  assert.equal(defaultBranchFrom(null), "main");
  assert.equal(defaultBranchFrom("garbage"), "main");
  assert.equal(defaultBranchOf(() => "origin/trunk"), "trunk");
  assert.equal(defaultBranchOf(() => { throw new Error("no origin/HEAD"); }), "main");
});

test("HEY-184: the base a command names is read from every spelling of the flag", () => {
  assert.equal(namedBaseOf(["--title", "t", "--base", "x"]), "x");
  assert.equal(namedBaseOf(["--base=x"]), "x");
  assert.equal(namedBaseOf(["-B", "x"]), "x");
  assert.equal(namedBaseOf(["-Bx"]), "x");
  assert.equal(namedBaseOf(["--title", "t"]), null, "no base is the default branch");
  assert.equal(namedBaseOf(["--base"]), null, "a flag with no value names nothing");
});

test("HEY-184: a base other than the default branch is refused with the rebase and the wait to do; the default branch and no base are not", () => {
  assert.equal(baseRefusal(null, "main"), null);
  assert.equal(baseRefusal("main", "main"), null);
  const refusal = baseRefusal("a11-692", "main") ?? "";
  assert.match(refusal, /`main`, not `a11-692`/);
  assert.match(refusal, /git fetch origin && git rebase origin\/main/);
  assert.match(refusal, /waits on that pull request/);
});

test("HEY-184: a command is refused only for a gh pull request create or edit based on another branch, however the command is laid out", () => {
  assert.notEqual(commandBaseRefusal("gh pr create --base a11-692 --title t", onMain), null);
  assert.notEqual(commandBaseRefusal("cd r && git push\ngh pr edit 7 -B a11-692", onMain), null);
  assert.equal(commandBaseRefusal("gh pr create --base main", onMain), null);
  assert.notEqual(commandBaseRefusal("gh -R o/r pr create --base a11-692", onMain), null, "a global flag before pr");
  assert.notEqual(commandBaseRefusal("gh pr create -B main -B a11-692", onMain), null, "the last base wins, as gh reads it");
  assert.equal(commandBaseRefusal("gh pr create -B a11-692 -B main", onMain), null);
  assert.equal(commandBaseRefusal("gh pr create --title 'x --base y'", onMain), null, "quoted text is no flag");
  assert.equal(commandBaseRefusal("gh pr view 7 --base y", onMain), null, "another subcommand is not a create");
  assert.equal(commandBaseRefusal("git diff --base y", onMain), null);
});
