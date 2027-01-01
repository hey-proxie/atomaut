/** HEY-642: offline, a qualified proposal becomes one draft on a fake code host and a bare repository. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../../lib/git/git-fixture.ts";
import { BRIEF_PATH } from "../candidate.test.support.ts";
import { folderOf, publishWorld } from "./publish.test.support.ts";
import { publish } from "./publish.ts";

test("results labelled live give one draft, made again from its base and patch, with its changeset and Acceptance file", async () => {
  const { board, id, source, origin, dependencies, host } = await publishWorld();
  const answer = await publish({ id, repo: null }, dependencies);
  const head = /from (improve\/\S+)$/.exec(answer)?.[1] as string;
  assert.equal(host.calls.length, 1);
  assert.deepEqual(host.calls[0].slice(0, -1), ["pr", "create", "--repo", "o/atomaut", "--head", head, "--base", "main", "--draft", "--title",
    "fix(brief): add one passage to the worker's brief against a repeated problem", "--body-file"]);
  fixtureGit(source, "fetch", "--quiet", origin, head);
  const diff = fixtureGit(source, "diff", "--name-only", "main", "FETCH_HEAD");
  const changed = diff.trim().split("\n");
  assert.deepEqual(changed,
    [`.acceptance/${head.replace("/", "~")}.md`, `.changeset/${head.replace("/", "-")}.md`, BRIEF_PATH]);
  const body = readFileSync(host.calls[0].at(-1) as string, "utf8");
  for (const part of ["Draft-because: ", "Closes: none — ", "T-1, T-2, T-3", "20 paired holdout cases: 20 better, 0 worse", "Pass rate 0% unchanged, 100% with the passage", "Cost: $120.00"]) assert.ok(body.includes(part), part);
  assert.ok(!body.includes("Checking each criterion lowers acceptance misses"), "no hypothesis is published");
  const work = join(folderOf(board, id), "work");
  assert.ok(!existsSync(work));
  assert.equal(fixtureGit(source, "status", "--porcelain"), "");
});
