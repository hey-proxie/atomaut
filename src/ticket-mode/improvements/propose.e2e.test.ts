/** HEY-642: offline, from fixture logs to a tested proposal folder, with real git in a disposable repository and a stand-in evaluator. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { BRIEF_PATH, briefPatch, CRITERION_PASS, repository } from "./candidate.test.support.ts";
import { askFor, NOW, repeatedFailure, standIn } from "./propose.test.support.ts";
import { propose } from "./propose.ts";

test("a failure that repeats becomes a tested proposal, and the source checkout is left as it was", async () => {
  const { root, board } = repeatedFailure();
  const { source } = repository();
  const patch = join(root, "example.patch");
  writeFileSync(patch, CRITERION_PASS);
  const state = () => [fixtureGit(source, "for-each-ref"), fixtureGit(source, "status", "--porcelain"), readFileSync(join(source, BRIEF_PATH), "utf8")];
  const before = state();
  const { evaluator, asked } = standIn();
  const answer = await propose(askFor({ patch }), { board, now: () => NOW, toolRoot: source, evaluator });
  assert.match(answer, /^qualified: better\n/);
  const folder = /proposal: (.+)$/m.exec(answer)?.[1] as string;
  assert.match(readFileSync(join(folder, "patch.diff"), "utf8"), /\+3\. .*Check each criterion by running something/);
  assert.notEqual(asked[0].base, asked[0].candidate);
  assert.ok(!existsSync(join(folder, "work")));
  assert.deepEqual(state(), before);
});

test("a passage the brief of an evaluation never shows ends as not exercised, with no trial", async () => {
  const { root, board } = repeatedFailure();
  const { source } = repository();
  const patch = join(root, "unseen.patch");
  writeFileSync(patch, briefPatch(4, " At all."));
  const { evaluator, asked } = standIn();
  assert.match(await propose(askFor({ patch }), { board, now: () => NOW, toolRoot: source, evaluator }), /^inconclusive: not exercised/);
  assert.equal(asked.length, 0);
});
