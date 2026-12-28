/** The pool tests' stand-in for git: what it answers from a repository's data, and that it refuses what it does not know. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { gitStandIn } from "./git-stand-in.test.support.ts";

const HEAD = "a".repeat(40);
const BASE_TIP = "b".repeat(40);
const inRepository = gitStandIn(() => ({ head: HEAD, branch: "ticket", base: "main", refs: { "origin/main": BASE_TIP, "refs/heads/main": BASE_TIP } }));

const ask = (...commandArguments: string[]) => inRepository("/repo", commandArguments);

test("the git stand-in answers a command that reads git as git does outside a repository", async () => {
  await assert.rejects(gitStandIn()("/nowhere", ["rev-parse", "HEAD"]), { code: 128, stderr: /not a git repository/ });
});

test("the git stand-in answers the head, the branch, a ref, the remote's branches and its default from a repository's data", async () => {
  assert.equal(await ask("rev-parse", "HEAD"), `${HEAD}\n`);
  assert.equal(await ask("rev-parse", "--abbrev-ref", "HEAD"), "ticket\n");
  assert.equal(await ask("rev-parse", "--verify", "--quiet", "origin/main"), `${BASE_TIP}\n`);
  assert.equal(await ask("ls-remote", "origin", "refs/heads/main"), `${BASE_TIP}\trefs/heads/main\n`);
  assert.equal(await ask("ls-remote", "origin", "refs/heads/gone"), "");
  assert.equal(await ask("ls-remote", "--symref", "origin", "HEAD"), `ref: refs/heads/main\tHEAD\n${BASE_TIP}\tHEAD\n`);
});

test("the git stand-in fails an unknown ref as git does", async () => {
  await assert.rejects(inRepository("/repo", ["rev-parse", "--verify", "--quiet", "origin/gone"]), { code: 1 });
  await assert.rejects(inRepository("/repo", ["rev-parse", "origin/gone"]), { code: 128 });
});

test("the git stand-in refuses by name a command it does not know, or cannot answer from data, and never answers it with nothing", async () => {
  await assert.rejects(gitStandIn()("/nowhere", ["gc", "--auto"]), /does not know `git gc --auto`/);
  await assert.rejects(inRepository("/repo", ["push", "--force", "origin", "HEAD:ticket"]), /cannot answer `git push --force origin HEAD:ticket`/);
});
