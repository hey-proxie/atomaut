import assert from "node:assert/strict";
import { test } from "node:test";

import type { Reviewer } from "./review/review.types.ts";
import { kept, NO_SANDBOX, SETTINGS, stageHost, stageWorld } from "./stage.test.support.ts";
import type { FindingsKept } from "./stage.test.support.types.ts";
import { runStage } from "./stage.ts";

/** Builder a writes a `sum` that fails on no numbers, and builder b one that answers 0. Both pass the repository's check. */
const BUILDERS = [
  'case "$EVAL_TREE" in */builds/a/*) body="numbers.reduce((x, y) => x + y)" ;; *) body="numbers.reduce((x, y) => x + y, 0)" ;; esac',
  'echo "export const sum = (...numbers) => $body;" > "$EVAL_TREE/sum.mjs"',
].join("\n");

/** The always-failing command is of one change only: each run of a command is a program, and a test file may start 50. */
const FINDINGS = {
  findings: [1, 2].flatMap((change) => [
    { change, summary: "no evidence", evidence: null },
    ...(change === 1 ? [{ change, summary: "fails everywhere", evidence: { kind: "command", command: "false" } }] : []),
    ...(change === 1 ? [{ change, summary: "killed", evidence: { kind: "command", command: "! grep -q numbers sum.mjs || kill -9 $$" } }] : []),
    { change, summary: "misquoted", evidence: { kind: "contract", ticketQuote: "Make sum subtract.", diffQuote: "numbers.reduce" } },
    { change, summary: "the sum of no numbers throws", evidence: { kind: "command", command: "node -e 'import(process.cwd() + \"/sum.mjs\").then(({ sum }) => sum())' || exit 3" } },
  ]),
};

/** A reviewer who reports the same findings of both changes, whatever the `prompt` shows, and calls them equal. */
const reviewer: Reviewer = ({ prompt }) => Promise.resolve({ said: prompt.includes("Review each one") ? JSON.stringify(FINDINGS) : "ANSWER: tie", usd: 0.01, tokens: 5 });

const oneReviewer = () => ({ ...SETTINGS, reviewers: 1 });

test("HEY-641: a finding without evidence, a command that fails everywhere or is killed, and a misquoted contract, block nothing, and a real reproduction blocks", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const result = await runStage(world.request, stageHost(world, { fake: BUILDERS, reviewer, settings: oneReviewer }));
  assert.deepEqual([result.kind, result.kind === "winner" && result.candidate, result.reason], ["winner", "b", "the other candidate has a proven blocking finding"]);
  const { findings } = JSON.parse(kept(world, "review-1-1-findings.json")) as FindingsKept;
  assert.deepEqual(findings.filter(({ isProven }) => isProven).map(({ candidate, summary }) => [candidate, summary]), [["a", "the sum of no numbers throws"]]);
  assert.deepEqual(findings.filter(({ quote }) => quote !== undefined), []);
  assert.equal(findings.length, 8);
});
