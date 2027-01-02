/** The commands the winner's brief gives a worker, run in a disposable repository. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { competitionText } from "./brief-text.ts";

const IDENTITY = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };

test("HEY-641: following the winner's commands keeps what was merged since the builds started, and what the branch holds", async () => {
  const root = temporaryDirectory("competition-winner-");
  const [repository, folder] = [join(root, "repository"), root];
  const run = (command: string): string => execFileSync("bash", ["-euc", command], { cwd: repository, encoding: "utf8", env: sandboxGitEnvironment(IDENTITY) });
  execFileSync("git", ["init", "--quiet", "--initial-branch=main", repository], { env: sandboxGitEnvironment() });
  run("echo one > kept && git add . && git commit --quiet -m start");
  const sha = run("git rev-parse HEAD").trim();
  run("echo built > built && git add built && git diff --cached --binary > ../a.patch && git rm --quiet -f built");
  run("echo two > merged-since && git add . && git commit --quiet -m since && git update-ref refs/remotes/origin/main HEAD && git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main");
  run("git switch --quiet -c ticket && echo own > left && git add . && git commit --quiet -m own && git remote add origin .");
  writeFileSync(join(folder, "base.json"), JSON.stringify({ sha, branch: "main" }));
  writeFileSync(join(folder, "record.json"), JSON.stringify({ version: 1, starts: 1, startedAt: 0, programs: [], result: { kind: "winner", candidate: "a", patch: join(root, "a.patch"), reason: "fixture" } }));

  const text = await competitionText({ step: 1, folder, result: "winner", usd: 0, tokens: 0, ms: 0 }, 1);
  const commands = text.matchAll(/^\d\. `(.+)`$/gm).map(([, command]) => command.replace("git fetch origin && ", "")).toArray();
  assert.equal(commands.length, 5, text);
  run(commands.join("\n"));

  assert.equal(run("git branch --show-current").trim(), "ticket");
  for (const name of ["kept", "built", "merged-since", "left"]) assert.equal(existsSync(join(repository, name)), true, name);
});
