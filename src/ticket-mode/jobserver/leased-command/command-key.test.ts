/** HEY-467: a command is known by its repository, the folder in it and a hash of its words, whatever its run names it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { commandKeyOf } from "./command-key.ts";
import type { CheckoutReads } from "./command-key.types.ts";

/** A checkout at `root`, the command run in `folder` of it, with the remote `url`. */
const checkout = (root: string, folder = "", url = "https://x:s3cret@github.com/o/r.git"): CheckoutReads => ({
  cwd: () => `${root}${folder}`,
  git: async (_folder, commandArguments) => (commandArguments.includes("rev-parse") ? `${root}\n/clones/r/.git\n` : `${url}\n`),
});

const keyOf = (argv: readonly string[], reads = checkout("/w/HEY-1")) => commandKeyOf(argv, reads);

test("HEY-467: the key is owner/repo, the folder and a hash, with neither a word of the command nor the remote's credential", async () => {
  const key = await keyOf(["pnpm", "test", "--token=hunter2"]);
  assert.match(present(key, "the key of the pnpm test command"), /^o\/r:\.:[0-9a-f]{16}$/);
  assert.ok(["pnpm", "hunter2", "s3cret"].every((word) => !present(key, "the key of the pnpm test command").includes(word)));
  const keyWithRemote = present(await keyOf(["make"], checkout("/w/HEY-1", "", "git@github.com:o/r")), "the make key with a remote");
  assert.match(keyWithRemote, /^o\/r:/);
  const keyWithoutRemote = present(await keyOf(["make"], checkout("/w/HEY-1", "", "")), "the make key with no remote");
  assert.match(keyWithoutRemote, /^r:\.:/);
});

test("HEY-467: the wrappers that only time or nice a command are not part of it", async () => {
  const plain = await keyOf(["pnpm", "test"]);
  assert.equal(await keyOf(["timeout", "550", "pnpm", "test"]), plain);
  assert.equal(await keyOf(["nice", "-n", "15", "ionice", "-c", "3", "nohup", "pnpm", "test"]), plain);
});

test("HEY-467: two worktrees agree, and a longer folder's name is not taken for the root", async () => {
  assert.equal(await keyOf(["node", "/w/HEY-1/x.ts"]), await keyOf(["node", "/w/HEY-2/x.ts"], checkout("/w/HEY-2")));
  assert.notEqual(await keyOf(["node", "/w/HEY-10/x.ts"]), await keyOf(["node", "/w/HEY-20/x.ts"], checkout("/w/HEY-2")));
});

test("HEY-467: another folder, or other env assignments, is another command", async () => {
  const plain = await keyOf(["pnpm", "test"]);
  const pnpmTestKey = present(await keyOf(["pnpm", "test"], checkout("/w/HEY-1", "/packages/a")), "the pnpm test key in another folder");
  assert.match(pnpmTestKey, /^o\/r:packages\/a:/);
  assert.notEqual(await keyOf(["env", "NODE_OPTIONS=--max-old-space-size=8192", "pnpm", "test"]), plain);
});

/** Reads in `folder` whose git says `message`. */
const failing = (message: string, folder = "/tmp/x"): CheckoutReads => ({ cwd: () => folder, git: async () => { throw new Error(message); } });

test("HEY-467: outside git the folder is the repository; a git read that fails, or too long a key, gives none", async () => {
  const keyOutsideGit = present((await keyOf(["make"], failing("fatal: not a git repository (or any parent)"))), "the make key outside any git repository");
  assert.match(keyOutsideGit, /^\/tmp\/x:\.:/);
  assert.equal(await keyOf(["make"], failing("git: timed out")), undefined);
  const deep = `/${"a".repeat(200)}`;
  const outside = failing("fatal: not a git repository", deep);
  assert.equal(await keyOf(["make"], outside), undefined);
});

test("HEY-467: of a remote's path the last two parts are the repository", async () => {
  const httpsRemoteKey = present(await keyOf(["make"], checkout("/w/HEY-1", "", "https://host/group/sub/repo.git/")), "the make key for an https remote");
  assert.match(httpsRemoteKey, /^sub\/repo:/);
});
