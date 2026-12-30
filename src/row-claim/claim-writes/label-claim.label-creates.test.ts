/** Tests of `label-claim.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { BODY, KEYED_FOUR,KEYED_REPO, keyedClaim, noGh, twoRepos } from "../../packaging/row-claim/row-claim-writes.test.support.ts";
import type { FakeRows, UnknownAct } from "../../packaging/row-claim/row-claim-writes.types.ts";
import { forgetActivation,substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import { REPO } from "../../project/project-identity.ts";
import type { Act, GhAnswer, GhCall, SaidAloud } from "../../row-claim.types.ts";
import { claimRow } from "./label-claim.ts";

const FOUR = ["in-progress", "session:worker-3566", "started", "was-ready"];

afterEach(() => forgetActivation());

/**
 * `rows` with the create of a `refuse`d label refused, as `gh` refuses a create: the operation throws for that label alone. The rows handed in are not changed.
 * @param refuse the label names whose create is refused
 */
const refusing = (refuse: string[]) => (rows: FakeRows) => ({
  ...rows,
  ensureLabelIn: (request: Parameters<FakeRows["ensureLabelIn"]>[0]) => {
    if (refuse.includes(request.name)) throw Object.assign(new Error("Command failed: gh label create"), { status: 1, stderr: "HTTP 502", stdout: "" });
    return rows.ensureLabelIn(request);
  },
});

/**
 * The fake code host holding a ready row 3566 of the tracker's repository, watched: `ops` are the operations asked of the rows in order. A label the code host is refused a create of is `refuse`d.
 * @param options the labels the code host refuses to create
 * @param options.refuse the label names whose create the code host refuses
 */
function fakeClaim({ refuse = [] as string[] } = {}) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.rows.set(3566, fakeRow(host.rowsWorld, 3566, { title: "A row", labels: ["ready"], body: BODY }));
  const watched = watchedRows({ ...host, rows: refusing(refuse)(host.rows) });
  substituteCodeHost(watched.host);
  const ops = () => watched.calls.map((call) => call.op);
  return { world: host.rowsWorld, calls: watched.calls, ops };
}

/**
 * A batch that answers every create and notes each batch it was handed; a label in `refuse` fails in the batch.
 * @param batches the list each batch handed in is noted on
 * @param refuse the label names that fail in the batch
 */
function fakeBatch(batches: GhCall[][], refuse: string[] = []) {
  return (calls: GhCall[]): GhAnswer[] => {
    batches.push(calls);
    return calls.map((call) => (refuse.includes(call.args[2]) ? { failed: true as const, stdout: "", stderr: "HTTP 502", status: 1 } : { stdout: "" }));
  };
}

/**
 * The stderr a claim wrote while it ran: a batch that could not run is said aloud, never swallowed.
 * @param act the claim to run while stderr is captured
 * @returns the claim's result and the lines written to stderr
 */
function saidAloud<T>(act: Act<T>): SaidAloud<T> {
  const said: string[] = [];
  const write = captureStderr(said);
  try { return { result: act(), said }; } finally { process.stderr.write = write; }
}

function captureStderr(said: string[]) {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => { said.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return write;
}

const claim = (dependencies: Record<string, unknown>) => claimRow(3566, "worker-3566", { run: noGh as never, moveStatus: () => ({ moved: true }), ...dependencies } as never);

const outcomeOf = (act: UnknownAct) => { try { return { returned: act() }; } catch (error) { return { threw: (error as Error).message }; } };

test("POSITIVE CONTROL: the one-at-a-time claim makes the four label creates in order, each before the label set", () => {
  const fake = fakeClaim();
  const result = claim({});
  assert.equal(result.claimed, true, "a clear row is claimed, so the calls below are the ones a claim makes");
  assert.deepEqual(fake.world.labelsCreated, FOUR, "the four labels, in the order the claim names them");
  const ops = fake.ops();
  assert.deepEqual(ops.filter((op) => op === "ensureLabelIn"), Array.from({ length: 4 }, () => "ensureLabelIn"));
  assert.ok(ops.indexOf("setRowLabels") > ops.lastIndexOf("ensureLabelIn"), "every create is before the label set");
});

test("the four creates go out in ONE batch, the code host's four commands, and the code host is not asked to create them again", () => {
  const batches: GhCall[][] = [];
  const fake = fakeClaim();
  const result = claim({ labelBatch: fakeBatch(batches) });
  assert.equal(result.claimed, true);
  assert.equal(batches.length, 1, "one batch, not one per label");
  assert.deepEqual(batches[0].map((call) => call.args[2]), FOUR, "the four commands, in the order the claim names them, none added and none dropped");
  assert.ok(batches[0].every((call) => call.args[1] === REPO), "each names the tracker's repository");
  assert.deepEqual(fake.ops().filter((op) => op === "ensureLabelIn"), [], "a create the batch answered is not asked of the code host again");
});

test("NOTHING AROUND THE LABEL SET MOVES: the fresh label read, the set and the re-read stay one at a time, in order, after the creates", () => {
  const sequential = fakeClaim();
  claim({});
  const oneByOne = sequential.ops().filter((op) => op !== "ensureLabelIn");
  const batched = fakeClaim();
  const batches: GhCall[][] = [];
  claim({ labelBatch: fakeBatch(batches) });
  assert.deepEqual(batched.ops().filter((op) => op !== "ensureLabelIn" && op !== "ensureLabelArgs"), oneByOne, "every call but the creates is the one-at-a-time claim's own, in its own order");
  assert.deepEqual(batches[0].filter((call) => call.args.includes("setRowLabels") || call.args[0] === "fake-read"), [], "no label set or read is in the batch");
  const ops = batched.ops();
  const reads = ops.map((op, at) => (op === "readRestRow" ? at : -1)).filter((at) => at >= 0);
  const put = ops.indexOf("setRowLabels");
  assert.ok(reads.some((at) => at < put) && reads.some((at) => at > put), "a label read right before the set and the re-read after it");
});

test("a REFUSED create is retried one at a time, and the claim says what the one-at-a-time claim says", () => {
  const sequentialFake = fakeClaim({ refuse: ["session:worker-3566"] });
  const before = outcomeOf(() => claim({}));
  assert.ok("threw" in before, "positive control: a refused create stops the claim today");
  assert.equal(sequentialFake.ops().includes("setRowLabels"), false);
  const batches: GhCall[][] = [];
  const fake = fakeClaim({ refuse: ["session:worker-3566"] });
  const { result: together, said } = saidAloud(() => outcomeOf(() => claim({ labelBatch: fakeBatch(batches, ["session:worker-3566"]) })));
  assert.deepEqual(together, before, "the same throw");
  assert.equal(fake.ops().includes("setRowLabels"), false, "and nothing was written to the row");
  assert.deepEqual(fake.world.labelsCreated, FOUR.slice(0, 1), "the creates ran one at a time, up to the refused one, as before");
  assert.ok(said.some((line) => /NOTE: .*label/.test(line)), "the batch's failure is said aloud, not swallowed");
});

test("a batch that cannot START does not stop the claim: the creates run one at a time", () => {
  const fake = fakeClaim();
  const { result, said } = saidAloud(() => claim({ labelBatch: () => { throw new Error("spawn node ENOENT"); } }));
  assert.equal(result.claimed, true);
  assert.deepEqual(fake.world.labelsCreated, FOUR, "all four, through the code host");
  assert.ok(said.some((line) => /spawn node ENOENT/.test(line)), "and the reason is said aloud");
});

test("a11ign/a11ign#4737: the same number as a primary row (481) is untouched -- its labels, its comments and its card", () => {
  const fake = twoRepos();
  keyedClaim({});
  assert.deepEqual(fake.primary().labels, ["ready"], "the first tracker's 481 is exactly `ready` as it was");
  assert.deepEqual(fake.primary().comments, []);
  assert.ok(fake.keyed().labels.includes("in-progress"), "control: the keyed 481 is the one that was claimed");
  assert.deepEqual(fake.moves.map((move) => move.url), [`https://github.com/${KEYED_REPO}/issues/481`]);
});

test("a11ign/a11ign#4737: the batched creates of a keyed claim name the keyed repository too, and nothing the batch holds is the first tracker's", () => {
  const fake = twoRepos();
  const batches: GhCall[][] = [];
  const result = keyedClaim({ labelBatch: fakeBatch(batches) });
  assert.equal(result.claimed, true);
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0].map((c) => c.args[2]), KEYED_FOUR);
  assert.deepEqual([...new Set(batches[0].map((c) => c.args[1]))], [KEYED_REPO]);
  assert.deepEqual(fake.world.labelsCreated, [], "and none of them was created again, one by one");
});
