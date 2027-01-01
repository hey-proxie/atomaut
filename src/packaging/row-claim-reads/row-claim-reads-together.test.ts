/**
 * a11ign/a11ign#3566, slice 4: THE CLAIM'S PRE-WRITE READS WAIT TOGETHER, NOT ONE AFTER THE OTHER.
 *
 * `claimRow` checks a row before it writes anything: its body (the template fields), its `blockedBy` edge, the rows this session already holds, the
 * row's Region and then every declared code repository's open pull requests. Each was one synchronous `gh`, so a claim waited for the SUM of them
 * (a read-only `check` counted 8 distinct `pr list` and 5 `issue view` of the one row, about 6.7 s). The fix moves WHEN they wait
 * (`readWithFirstWaveTogether`, the gate's seam from slices 2, 3 and 5) and nothing else, so what is pinned is:
 *   - the control: a `run` handed in (a test's stand-in for `gh`) is NOT batched, and reads one call at a time in today's order;
 *   - the pre-write reads the rehearsal can foresee go out in ONE batch, the same calls the one-at-a-time claim made, none added and none dropped
 *     (a refused one replays as the throw it was and is retried exactly as before);
 *   - what it cannot foresee (the claimed-rows list, which is asked only once the row's Region names a file) still runs on its own, through `run`;
 *   - NOTHING FROM THE FIRST WRITE ON IS BATCHED: the label reads either side of the claiming write stay fresh and sequential, and a write is never
 *     rehearsed;
 *   - the import of the batch helper from the gate runs nothing and makes no cycle (condition 4 of the Region).
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { forgetActivation, loadedCodeHost, substituteCodeHost } from "../../plugins/active.ts";
import type { ClaimRowDependencies, GhCall } from "../../row-claim.types.ts";
import { readsRowsByLabel } from "../row-state/rows-by-label-fixtures.ts";
import { beforeFirstWrite, claim, fakeBatch, fieldsOf, isLabelRead, isWrite, keyOf,REST, sequentialRun } from "./row-claim-reads-together.test.support.ts";
import type { BatchNoted, BatchRequest } from "./row-claim-reads-together.types.ts";

afterEach(() => forgetActivation());

const WITH_REGION = `## Region\n\n\`\`\`\nsrc/the-claimed-file.mjs\n\`\`\`\n${REST}`;

const shape = (call: GhCall) => `${call.args.slice(0, 2).join(" ")} ${fieldsOf(call.args)}`.trim();

test("POSITIVE CONTROL: the one-at-a-time claim reads the body, the edge, the held rows and each repository's pull requests BEFORE its first write", () => {
  const seen: GhCall[] = [];
  const result = claim({ run: sequentialRun(seen) });
  assert.equal(result.claimed, true, "a clear row is claimed, so the reads below are the ones a claim makes");
  const reads = beforeFirstWrite(seen).map(shape);
  assert.ok(reads.some((read) => read.startsWith("issue view") && read.split(" ").pop()?.split(",").includes("body")), "the body is read");
  assert.ok(reads.some((read) => read.endsWith("blockedBy")), "the edge is read");
  assert.ok(beforeFirstWrite(seen).some((call) => readsRowsByLabel(call.args)?.label === CLAIM_LABEL), "the held rows are listed");
  assert.ok(reads.some((read) => read.startsWith("pr list")), "each declared repository's pull requests are listed");
  assert.ok(isWrite(seen[beforeFirstWrite(seen).length].args), "the write follows the reads");
});

test("the claimed-rows list is ONE read in the first wave: B2's held rows ask it, and B4's Regions are compared from that same answer", () => {
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  const sequential: GhCall[] = [];
  claim({ run: sequentialRun(sequential, { body: WITH_REGION }) });
  claim({ run: sequentialRun(left, { body: WITH_REGION }), batch: fakeBatch(batches, { body: WITH_REGION }) });
  const isClaimedListRead = (call: GhCall) => readsRowsByLabel(call.args)?.label === CLAIM_LABEL;
  assert.equal(sequential.filter(isClaimedListRead).length, 1, "today's claim asks the claimed rows once, for B2 and B4 together");
  assert.equal(batches[0].filter(isClaimedListRead).length, 1, "the rehearsal foresaw it at B2, whose read needs no Region");
  assert.deepEqual(left.filter(isClaimedListRead), [], "so B4's comparison was answered from it and nothing was asked again");
  assert.deepEqual([...batches[0], ...beforeFirstWrite(left)].map(keyOf).toSorted(compareCodeUnits), beforeFirstWrite(sequential).map(keyOf).toSorted(compareCodeUnits),
    "every read of the one-at-a-time claim still happens exactly once");
});

test("RESUMING a row this session already holds asks the body and the edge together, and nothing about eligibility", () => {
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  const mine = [{ name: CLAIM_LABEL }, { name: "session:worker-3566" }];
  const result = claim({ run: sequentialRun(left, { labels: mine }), batch: fakeBatch(batches, { labels: mine }) });
  assert.equal(result.claimed, true);
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0].map(shape).toSorted(compareCodeUnits), ["issue view blockedBy", "issue view body,labels"]);
  assert.deepEqual(left.filter((call) => call.args[0] === "pr" || call.args[1] === "list"), [], "a resume spends no round trip on a front that was never new");
});

/** Claims the row as the command does, with no `run` unless `dependencies` hands one in, and notes each read made alone in `alone` and each batch the code host was asked together, with how many were made alone before it. */
function claimNoting(dependencies: ClaimRowDependencies) {
  const alone: GhCall[] = [];
  const together: BatchNoted[] = [];
  const run = sequentialRun(alone);
  const host = loadedCodeHost();
  const answer = fakeBatch([]);
  const runTogether = ({ calls }: BatchRequest) => { together.push({ calls, after: alone.length }); return answer(calls); };
  substituteCodeHost({ ...host, rows: { ...host.rows, runTogether } } as never);
  return { outcome: claim({ run, ...dependencies }), alone, together };
}

test("THE WIRING: the claim reads its pre-write checks through the gate's seam and reads the labels outside it", () => {
  const { outcome, alone, together } = claimNoting({ run: undefined });
  assert.equal(outcome.claimed, true);
  const [checks] = together;
  assert.deepEqual(alone.slice(0, checks.after).map((call) => isLabelRead(call.args)), [true], "the claim gate makes the first label read, alone and before the rehearsal's batch");
  assert.deepEqual(checks.calls.filter((call) => isLabelRead(call.args) || isWrite(call.args)), [], "and it is not part of the batch, nor is any write");
  const asked = checks.calls.map(shape);
  for (const read of ["issue view blockedBy", "issue view body,labels"]) assert.ok(asked.includes(read), `${read} is asked in the batch: ${asked.join("; ")}`);
  assert.deepEqual(claimNoting({}).together, [], "CONTROL: a `run` handed in is not batched");
});
