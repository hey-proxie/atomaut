/** HEY-642: offline, a qualified proposal becomes one draft on a fake code host and a bare repository. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../../lib/git/git-fixture.ts";
import { BRIEF_PATH } from "../candidate.test.support.ts";
import { readLedger } from "../ledger.ts";
import { folderOf, publishWorld } from "./publish.test.support.ts";
import { publish } from "./publish.ts";

test("results labelled live give one draft, made again from its base and patch, with its changeset and Acceptance file", async () => {
  const { board, id, source, origin, dependencies, host } = await publishWorld();
  const base = readLedger(board.stateDir).find((line) => "base" in line)?.base as string;
  fixtureGit(source, "commit", "--quiet", "--allow-empty", "--message", "later: the checkout's HEAD is no longer the base");
  installModules(source);
  const accept = (_command: string, checkout: string): number => (existsSync(join(checkout, "node_modules", "marker")) ? 0 : 1);
  const answer = await publish({ id, repo: null }, { ...dependencies, accept });
  const head = /from (improve\/[0-9a-f]{8}-[0-9a-f]{12})$/.exec(answer)?.[1] as string;
  assert.equal(host.calls.length, 1);
  assert.deepEqual(host.calls[0].slice(0, -1), ["pr", "create", "--repo", "o/atomaut", "--head", head, "--base", "main", "--draft", "--title",
    "fix(brief): add one passage to the worker's brief against a repeated problem", "--body-file"]);
  fixtureGit(source, "fetch", "--quiet", origin, head);
  assert.equal(fixtureGit(source, "rev-parse", "FETCH_HEAD^").trim(), base, "the draft is on the commit that was tried");
  const diff = fixtureGit(source, "diff", "--name-only", base, "FETCH_HEAD");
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

/** Gives the checkout `source` installed dependencies, which git does not see. */
function installModules(source: string): void {
  mkdirSync(join(source, "node_modules"));
  writeFileSync(join(source, "node_modules", "marker"), "");
  writeFileSync(join(source, ".git", "info", "exclude"), "node_modules\n");
}
