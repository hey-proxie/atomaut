/** HEY-524: pull requests that finish a plan step together finish it. The first tests run the real pool through `refreshTracker`; the rest read the bodies through `declare`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { run, seedPullAt, type World, world } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { declare, recordDeclared } from "../queue/merge/queue-declarations.ts";
import type { ReadDeclaration } from "../queue/merge/queue-declarations.types.ts";
import { doesSayStepFinishesOnMerge } from "../ticket-source/ticket-references/partial-line.ts";
import type { PullEnd } from "./parts-finish-step.types.ts";

const CONTROL = "https://github.com/a11ign/control/pull/244";
const WORKER = "https://github.com/a11ign/screenreader-worker/pull/242";
const PULLS = [CONTROL, WORKER];
const other = (url: string): string => (url === CONTROL ? WORKER : CONTROL);
/** The `Partial:` words of the pull request at `url`, in the case's own wording, for the last step of a plan of `of` steps or step 2 of it. */
const wordsOf = (url: string, of = 2): string => `step 1 of ${of} is the last step finished; step 2 finishes when this pull request and ${other(url)} have both merged.`;
const bodyOf = (url: string, of = 2): string => `Refs NBF-1\n\nPartial: ${wordsOf(url, of)}\nPart-of: step 2 of ${of}\nCloses: none — NBF-1 completes when ${other(url)} merges\n`;

/** NBF-1's run over a plan of `of` steps with step 1 recorded, finished on both pull requests, each open, with the outcome's words `partial` when given. */
function bothOpen(of: number, partial?: string): World {
  const made = world();
  for (const url of PULLS) {
    seedPullAt(made.codeHost, url, { state: "open", body: bodyOf(url, of) });
    made.tracker.linkPull("NBF-1", url, "open");
  }
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), steps: [{ step: 1, of, prs: [] }], phase: "finished", finishedAt: 100, ...(partial !== undefined && { partial }),
    outcome: { kind: "ready-pr", prs: PULLS.map((url) => ({ repo: "a11ign", url })) } }] });
  return made;
}

/** In the world `made`, the pull request at `url` ends as `end` says (its `state`, and the plan's size `of`), and the board sweeps. */
async function settle(made: World, url: string, end: PullEnd): Promise<void> {
  const { state, of = 2 } = end;
  seedPullAt(made.codeHost, url, { state, body: bodyOf(url, of) });
  made.tracker.linkPull("NBF-1", url, state);
  await made.pool.refreshTracker();
}

const isCompleted = async (made: World): Promise<boolean> => {
  const states = await made.tracker.stateTypes(["NBF-1"]);
  return states.get("NBF-1") === "completed";
};

for (const order of [PULLS, PULLS.toReversed()]) {
  for (const partial of [undefined, wordsOf(CONTROL)]) {
    test(`HEY-524: ${order[0] === CONTROL ? "control" : "worker"} merges first, outcome partial ${partial === undefined ? "absent" : "set"}: the ticket is finished and nothing is queued`, async () => {
      const made = bothOpen(2, partial);
      assert.equal(run(made).partial, partial);
      await settle(made, order[0], { state: "merged" });
      assert.deepEqual([run(made).phase, run(made).continues], ["finished", undefined], "nothing is queued while the other is open");
      await settle(made, order[1], { state: "merged" });
      await made.pool.refreshTracker();
      assert.deepEqual([run(made).phase, run(made).partial, run(made).continues, run(made).partialOverruled], ["finished", undefined, undefined, undefined]);
      assert.equal(await isCompleted(made), true);
    });
  }
}

for (const closed of PULLS) {
  test(`HEY-524: ${closed === CONTROL ? "control" : "worker"} closed without a merge: step 2 is queued again`, async () => {
    const made = bothOpen(2);
    await settle(made, other(closed), { state: "merged" });
    await settle(made, closed, { state: "closed" });
    assert.deepEqual([run(made).phase, run(made).continues?.part, run(made).continues?.prs], ["queued", { step: 2, of: 2 }, [other(closed)]]);
    assert.equal(await isCompleted(made), false);
  });
}

test("HEY-524: parts that finish step 2 of 3 record it with both pull requests and queue step 3", async () => {
  const made = bothOpen(3, wordsOf(CONTROL, 3));
  await settle(made, CONTROL, { state: "merged", of: 3 });
  await settle(made, WORKER, { state: "merged", of: 3 });
  assert.deepEqual([run(made).phase, run(made).continues, run(made).partialOverruled], ["queued", undefined, undefined]);
  assert.deepEqual(run(made).steps?.at(-1), { step: 2, of: 3, prs: PULLS });
});

const MERGED = new Set(PULLS);
const part = (url: string, remains: string, of = 2): ReadDeclaration => ({ url, declaration: { kind: "partial", remains }, partOf: { step: of, of } });
const kindOf = (read: readonly ReadDeclaration[]): string => declare(read, 2, MERGED).kind;

test("HEY-524: two parts that each name the other, both merged, close the ticket", () => {
  assert.equal(kindOf(PULLS.map((url) => part(url, wordsOf(url)))), "closes");
});

const KEPT_OPEN: readonly (readonly [string, string])[] = [
  ["a named pull request that is not merged", `step 2 finishes when ${WORKER} and a11ign/other#9 have merged`],
  ["a bare `#<n>`", `step 2 finishes when ${WORKER} and #9 have merged`],
  ["no pull request named", "step 2 finishes when the other pull request has merged"],
  ["a merged pull request and work left", `step 1 of 2; the UI, which uses ${WORKER}`],
  ["a step before the one before this", `step 0 of 2; step 2 finishes when ${WORKER} has merged`],
  ["a plan of another size", `step 1 of 3; step 2 finishes when ${WORKER} has merged`],
  ["another step after `when`", "step 2 finishes when step 1 has merged"],
  ["another step after `when`, with a pull request", `step 2 finishes when step 3 in ${WORKER} has merged`],
  ["emphasis inside a step of another plan", `**step 1** of 3; step 2 finishes when ${WORKER} has merged`],
  ["work left in another clause", `step 2 finishes when ${WORKER} has merged; the docs still remain`],
  ["work left after a comma", `step 2 finishes when ${WORKER} has merged, and the docs are written`],
  ["work before the merge", `step 2 finishes when the docs are written after ${WORKER} merges`],
  ["a pull request waited for in words", `step 2 finishes when ${WORKER} and the UI pull request have merged`],
  ["a reference with no owner", `step 2 finishes when ${WORKER} and control#244 have merged`],
  ["an address of no pull request", `step 2 finishes when ${WORKER} and https://gitlab.com/x/y/-/merge_requests/3 have merged`],
];

for (const [name, words] of KEPT_OPEN) {
  test(`HEY-524: the step stays open for ${name}`, () => {
    assert.deepEqual(declare([part(CONTROL, words)], 2, MERGED), { kind: "partial", remains: words, partOf: { step: 2, of: 2 }, urls: [CONTROL] });
  });
}

test("HEY-524: `step 1 of 4; step 4 finishes when ...` stays a part", () => {
  assert.equal(kindOf([part(CONTROL, `step 1 of 4; step 4 finishes when ${WORKER} has merged`, 4)]), "partial");
});

test("HEY-524: a second part of the step that names work left, or another plan size, keeps it open", () => {
  const first = part(CONTROL, wordsOf(CONTROL));
  assert.equal(kindOf([first, part(WORKER, "step 1 of 2; the docs remain")]), "partial");
  const longer: ReadDeclaration = { ...part(WORKER, `step 2 finishes when ${CONTROL} has merged`), partOf: { step: 2, of: 3 } };
  assert.equal(kindOf([first, longer]), "partial");
});

const BESIDE: readonly (readonly [string, ReadDeclaration])[] = [
  ["free words of work left, no `Part-of:`", { url: WORKER, declaration: { kind: "partial", remains: "the docs remain" } }],
  ["a pass of a repeating step", { url: WORKER, declaration: { kind: "partial", remains: "pass 2 of step 1 (repeats)" } }],
  ["finishing words with no `Part-of:`", { url: WORKER, declaration: { kind: "partial", remains: `the ticket completes when ${CONTROL} and a11ign/x#1 have merged` } }],
];

for (const [name, sibling] of BESIDE) {
  test(`HEY-524: a finishing part beside a sibling with ${name} stays a part`, () => {
    const finishing = part(CONTROL, wordsOf(CONTROL));
    assert.equal(kindOf([finishing, sibling]), "partial");
  });
}

test("HEY-524: a finishing part that names its own step, beside a sibling that declares nothing, closes the ticket", () => {
  const finishing = part(CONTROL, `step 2 of 2 finishes when ${WORKER} has merged`);
  assert.equal(kindOf([finishing, { url: WORKER, declaration: null }]), "closes");
});

test("HEY-524: a part of an earlier step does not decide the latest one", () => {
  const earlier: ReadDeclaration = { url: WORKER, declaration: { kind: "partial", remains: "step 0 of 2; the docs remain" }, partOf: { step: 1, of: 2 } };
  const latest = part(CONTROL, wordsOf(CONTROL));
  assert.equal(kindOf([earlier, latest]), "closes");
});

const LAST = { step: 2, of: 2 };
const WORDINGS: readonly (readonly [string, boolean])[] = [
  ["step 2 finishes when both have merged", true],
  ["**Step 2 of 2** completes once they all have merged.", true],
  ["step 2 closes when a11ign/x#1 has merged", true],
  ["step 2 is complete when both are merged", true],
  ["step 2 is completed once it is merged", true],
  [`step 2 is done when ${WORKER} merges`, true],
  ["step 2 is finished once both merge", true],
  ["step 2 finishes when all are all merged", true],
  ["the ticket completes when both have merged", true],
  ["step 2 finishes when both have not merged", false],
  ["step 2 finishes when both have merged and the docs are written", false],
  ["step 2 starts when both have merged", false],
  ["step 2 finishes after both have merged", false],
  ["step 2 does not finish when both have merged", false],
  ["what step 2 finishes when merged", false],
  ["step 3 finishes when both have merged", false],
  ["step 2 of 3 finishes when both have merged", false],
  ["step 2 finishes when step 3 has merged", false],
  ["step 1 of 2 is done; step 2 finishes when both have merged", true],
  ["step 2 finishes when both have merged; the docs remain", false],
  ["step 1 of 2 is done", false],
];

test("HEY-524: the wordings that say a step finishes on a merge", () => {
  for (const [words, isSaid] of WORDINGS) assert.equal(doesSayStepFinishesOnMerge(words, LAST), isSaid, words);
  assert.equal(doesSayStepFinishesOnMerge("the ticket completes when both have merged", { step: 2, of: 3 }), false, "only the last step is the ticket");
});

/** The `partialOverruled` a finished run with the outcome words `partial` gets from the declaration `declared`. */
function overruledBy(partial: string, declared: ReturnType<typeof declare>): unknown {
  const made = world();
  const queue = { ...made.store.get(), entries: [{ ...run(made), phase: "finished" as const, partial }] };
  return recordDeclared(queue, "NBF-1", { declared, closing: "Closes" }).entries[0].partialOverruled;
}

test("HEY-524: an outcome agrees only when it says the finished step finishes", () => {
  const closes = { kind: "closes" as const, urls: PULLS };
  const next = { kind: "partial" as const, remains: "step 2 of 3 finished: every pull request its parts name has merged", urls: PULLS };
  assert.equal(overruledBy(wordsOf(CONTROL), closes), undefined);
  assert.equal(overruledBy(wordsOf(CONTROL, 3), next), undefined);
  assert.notEqual(overruledBy("step 1 of 2; the docs remain", closes), undefined);
  assert.notEqual(overruledBy("step 1 of 2; step 2 finishes when the follow-up merges", closes), undefined);
  assert.notEqual(overruledBy("step 1 of 2; the ticket completes when both have merged", closes), undefined);
  assert.notEqual(overruledBy("step 1 of 3; step 2 finishes when a11ign/other#8 merges", next), undefined);
  assert.notEqual(overruledBy("step 1 of 3; the docs remain", next), undefined);
  assert.notEqual(overruledBy("step 1 of 3; the docs remain", { ...next, remains: "the docs remain" }), undefined);
});
