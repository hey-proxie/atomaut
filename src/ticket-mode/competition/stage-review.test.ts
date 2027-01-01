import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Launch } from "../../ticket-eval/run/run.types.ts";
import type { Reviewer } from "./review/review.types.ts";
import type { StageRun, Start } from "./stage.types.ts";
import { reviewCandidates } from "./stage-review.ts";

const FINDINGS = { findings: [{ change: 1, summary: "probe", evidence: { kind: "command", command: "node probe.mjs" } }] };

const reviewer: Reviewer = ({ prompt }) => Promise.resolve({ said: prompt.includes("Review each one") ? JSON.stringify(FINDINGS) : "ANSWER: tie", usd: 0, tokens: 0 });

/** The one command a reviewer's finding starts when `leftMs` of the competition is left. No sandbox is made: what would start it is only recorded. */
async function commandWith(leftMs: number): Promise<Launch> {
  const root = temporaryDirectory("atomaut-test-competition-deadline-");
  for (const candidate of ["a", "b"]) writeFileSync(join(root, `build-${candidate}.patch`), `+${candidate}\n`);
  const launches: Launch[] = [];
  const request = { model: "opus", repository: "widgets", clone: join(root, "clone"), folder: root, ticket: { title: "t", description: "d" }, step: null, attachments: [] };
  const run = {
    request, work: join(root, "work"), toolchain: { environment: {}, readable: [], path: [] }, deadline: () => leftMs,
    stage: { reviewerOf: () => reviewer, settings: () => undefined },
    launch: (launch: Launch) => (launches.push(launch), Promise.resolve({ status: 0, isTimedOut: false, stdout: "", stderr: "" })),
  } as unknown as StageRun;
  const start: Start = { ready: { tree: temporaryDirectory("atomaut-test-competition-start-"), branch: "someone/w-1" }, check: "true" };
  await reviewCandidates(run, start, { round: 1, reviewer: 1, candidates: ["a", "b"], earlier: [], shareUsd: 1, signal: new AbortController().signal });
  assert.equal(launches.length, 1);
  return launches[0];
}

test("HEY-641: a finding's command gets what is left of maxMinutes, and never more than 10 minutes", async () => {
  const [nearTheEnd, early] = await Promise.all([commandWith(1234), commandWith(3_600_000)]);
  assert.deepEqual([nearTheEnd.timeoutMs, early.timeoutMs], [1234, 600_000]);
});

test("HEY-641: the patch is removed from a command's sandbox by a path that cannot be empty", async () => {
  const { args } = await commandWith(1234);
  assert.ok(args.some((each) => each.includes('rm "${EVAL_TICKET_DIR:?}/candidate.patch"')), args.join(" "));
});
