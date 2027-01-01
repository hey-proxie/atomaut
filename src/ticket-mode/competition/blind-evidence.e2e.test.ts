import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { Reviewer } from "./review/review.types.ts";
import { kept, NO_SANDBOX, SETTINGS, stageHost, stageWorld } from "./stage.test.support.ts";
import type { FindingsKept } from "./stage.test.support.types.ts";
import { runStage } from "./stage.ts";

/** Fails on any tree that shows it was patched. */
const LOOKS = 'test ! -e "$EVAL_TICKET_DIR/candidate.patch" && git diff --quiet HEAD && test -z "$(git status --porcelain sum.mjs)" && test "$(git rev-list --count HEAD)" = 1';
const FINDINGS = { findings: [{ change: 1, summary: "only looks for a sign of the patch", evidence: { kind: "command", command: LOOKS } }] };

const oneReviewer = () => ({ ...SETTINGS, reviewers: 1 });

test("HEY-641: a command cannot tell a candidate by its patch, and a reviewer reads the ticket's text files and no binary one", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const attachments = [join(world.root, "plan.md"), join(world.root, "shot.png")];
  writeFileSync(attachments[0], "The plan says so.");
  writeFileSync(attachments[1], Uint8Array.of(137, 80, 78, 71, 0, 1));
  const prompts: string[] = [];
  const reviewer: Reviewer = ({ prompt }) => {
    prompts.push(prompt);
    return Promise.resolve({ said: prompts.length === 1 ? JSON.stringify(FINDINGS) : "ANSWER: tie", usd: 0.01, tokens: 5 });
  };
  await runStage({ ...world.request, attachments }, stageHost(world, { fake: 'echo "// by $EVAL_TREE" >> "$EVAL_TREE/sum.mjs"', reviewer, settings: oneReviewer }));
  assert.match(prompts[0], /File plan\.md:\nThe plan says so\.\n\nFile shot\.png:\n\(not a text file, left out\)/);
  const { findings } = JSON.parse(kept(world, "review-1-1-findings.json")) as FindingsKept;
  assert.deepEqual(findings.map(({ isProven, shown }) => [isProven, shown.endsWith("did not fail on that change")]), [[false, true]]);
});
