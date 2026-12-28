/** HEY-467: the live reads of a command's key, on a real repository */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { commandKeyOf, liveCheckoutReads } from "./command-key.ts";

test("HEY-467: a real checkout gives owner/repo and the folder in it, without a remote its folder's name, and outside git the folder", async () => {
  const root = join(realpathSync(temporaryDirectory("command-key-")), "named");
  const inner = join(root, "packages", "a");
  mkdirSync(inner, { recursive: true });
  const key = () => commandKeyOf(["make"], { ...liveCheckoutReads, cwd: () => inner });
  assert.ok((await key())!.startsWith(`${inner}:.:`));
  fixtureGit(root, "init", "--quiet");
  assert.match((await key())!, /^named:packages\/a:/);
  fixtureGit(root, "remote", "add", "origin", "git@github.com:o/r.git");
  assert.match((await key())!, /^o\/r:packages\/a:/);
  assert.equal(liveCheckoutReads.cwd(), process.cwd());
  await assert.rejects(liveCheckoutReads.git(inner, ["no-such-verb"]), /^Error: git: 'no-such-verb' is not a git command/);
});
