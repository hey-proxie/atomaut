/** Tests of `label-claim.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { beforeFirstWrite, claim, fakeBatch, isLabelRead,isWrite, keyOf, sequentialRun } from "../../packaging/row-claim-reads/row-claim-reads-together.test.support.ts";
import type { StderrRestore } from "../../packaging/row-claim-reads/row-claim-reads-together.types.ts";
import { forgetActivation } from "../../plugins/active.ts";
import type { Act, GhCall, SaidAloud } from "../../row-claim.types.ts";

const hasAll = (arguments_: string[], ...words: string[]) => words.every((word) => arguments_.includes(word));

afterEach(() => forgetActivation());

/**
 * Runs the claim one at a time and batched with `word` refused, and compares what each said and which reads each made.
 * @param word the argv word that makes a call of the fake `gh` fail
 */
/**
 * The lines of a claim's stderr that say INCONCLUSIVE, counted.
 * @param lines the stderr lines to count from
 */
const inconclusive = (lines: string[]) => lines.filter((line) => /INCONCLUSIVE/.test(line)).length;

function assertRefusedReadReplays(word: string): void {
  const sequential: GhCall[] = [];
  const { result: sequentialResult, said: saidBefore } = saidAloud(() => claim({ run: sequentialRun(sequential, { refuse: [word] }) }));
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  const { result: together, said } = saidAloud(() => claim({ run: sequentialRun(left, { refuse: [word] }), batch: fakeBatch(batches, { refuse: [word] }) }));
  assert.deepEqual(together, sequentialResult, `${word}: the claim says what the one-at-a-time claim says`);
  assert.equal(inconclusive(said), inconclusive(saidBefore), `${word}: a refused read is said aloud as often as it was`);
  if (word === "pr") assert.equal(inconclusive(said), 1, "pr: and it IS said once (positive control for the comparison)");
  const all = [...batches[0], ...beforeFirstWrite(left)].map(keyOf).toSorted(compareCodeUnits);
  const today = beforeFirstWrite(sequential).map(keyOf).toSorted(compareCodeUnits);
  if (word === "pr") assertOnlyPullRequestExtras(all, today);
  else assert.deepEqual(all, today, `${word}: the same calls in all, the repeat of a refused read going out again exactly as before`);
}

/**
 * With a refused pull-request list, the batch asks the later repositories' lists too, and nothing the one-at-a-time claim made is dropped.
 * @param all the keys of every read the batched claim made, sorted
 * @param today the keys of every read the one-at-a-time claim made, sorted
 */
function assertOnlyPullRequestExtras(all: string[], today: string[]): void {
  assert.deepEqual(today.filter((key) => !all.includes(key)), [], "no read the one-at-a-time claim made is dropped");
  const extra = all.filter((key) => !today.includes(key));
  assert.ok(extra.length > 0 && extra.every((key) => key.startsWith('["pr","list"')), "the extra reads are the later repositories' pull-request lists, nothing else");
}

/**
 * What the claim said aloud while it ran: B4 names a refused pull-request list, and a refusal swallowed into an empty answer would say nothing.
 * @param act the claim to run while stderr is recorded
 */
function saidAloud<T>(act: Act<T>): SaidAloud<T> {
  const said: string[] = [];
  const restore = recordStderrInto(said);
  try { return { result: act(), said }; } finally { restore(); }
}

/**
 * Sends what is written to stderr into `said`, until the returned function puts stderr back.
 * @param said the list each written chunk is appended to
 */
function recordStderrInto(said: string[]): StderrRestore {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => { said.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

test("CONTROL: a run handed in is not batched -- its calls arrive one at a time, with no rehearsal pass", () => {
  const seen: GhCall[] = [];
  claim({ run: sequentialRun(seen) });
  const keys = beforeFirstWrite(seen).map(keyOf);
  assert.equal(new Set(keys).size, keys.length, "no call twice: the read-once cache folded the repeats, and a rehearsal pass would repeat them");
});

test("the pre-write reads go out in ONE batch, and they are the calls the one-at-a-time claim made", () => {
  const sequential: GhCall[] = [];
  claim({ run: sequentialRun(sequential) });
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  const result = claim({ run: sequentialRun(left), batch: fakeBatch(batches) });
  assert.equal(result.claimed, true);
  assert.equal(batches.length, 1, "one batch, not one per read");
  const batched = batches[0].map(keyOf);
  const wanted = beforeFirstWrite(sequential).slice(1).map(keyOf);
  assert.deepEqual([...batched].toSorted(compareCodeUnits), [...wanted].toSorted(compareCodeUnits), "the same reads, none added and none dropped");
  assert.ok(batches[0].some((call) => call.args[0] === "pr"), "the pull-request lists are in it");
  assert.equal(batches[0].filter((call) => hasAll(call.args, "view")).length, 2, "the row's body and its edge, once each");
  assert.deepEqual(left.filter((call) => batched.includes(keyOf(call))), [], "a read the batch answered is not asked again");
});

test("NOTHING FROM THE FIRST WRITE ON IS BATCHED: the label reads either side of the write stay fresh, and no write is in the batch", () => {
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  claim({ run: sequentialRun(left), batch: fakeBatch(batches) });
  assert.deepEqual(batches[0].filter((call) => isWrite(call.args)), [], "a write is never rehearsed or batched");
  const labelReads = left.filter((call) => isLabelRead(call.args));
  assert.ok(labelReads.length >= 2, "the labels are read before the checks and again right before the write, each through `run`");
  assert.deepEqual(batches[0].filter((call) => isLabelRead(call.args)), [], "and neither is in the batch");
  assert.equal(isLabelRead(left[0].args), true, "the first thing the claim asks is still the labels, on its own");
});

test("a REFUSED read replays as the throw it was and is retried as before: the same verdict, no read dropped", () => {
  for (const word of ["blockedBy", "body", "pr"]) assertRefusedReadReplays(word);
});

test("a refusal BEFORE the write is still a refusal, with nothing written", () => {
  const body = "## Template\n";
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  const result = claim({ run: sequentialRun(left, { body }), batch: fakeBatch(batches, { body }) });
  const sequential: GhCall[] = [];
  const same = claim({ run: sequentialRun(sequential, { body }) });
  assert.deepEqual(result, same);
  assert.deepEqual(left.filter((call) => isWrite(call.args)), sequential.filter((call) => isWrite(call.args)), "the writes are the one-at-a-time claim's own");
});
