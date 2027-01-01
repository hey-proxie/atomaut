/** HEY-642: what `propose` refuses, how an attempt ends and what it leaves, with the candidate and the evaluator standing in. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { casesDirectory } from "../../ticket-eval/capture/capture.ts";
import type { EvaluationAsk } from "./evaluator.types.ts";
import { improvementsDirectory } from "./folders.ts";
import { attemptsOf, readLedger } from "./ledger.ts";
import { askFor, EVIDENCE, heldElsewhere, NOW, repeatedFailure, standIn, writeCase } from "./propose.test.support.ts";
import type { Changes, Shown } from "./propose.test.support.types.ts";
import { propose } from "./propose.ts";
import type { Candidates, Proposal } from "./propose.types.ts";
import type { Board } from "./sources.types.ts";

const candidates = ({ isAnother = true, passage = "Check each one.", candidate = "c" } = {}): Candidates => {
  const made = { clone: "/clone", base: "b", candidate, path: "src/ticket-mode/worker-files/work-brief.ts", passage, diff: "the diff\n" };
  return { make: () => made, open: () => ({ clone: "/clone", base: "b", brief: "the brief" }), insert: () => made, writesAnotherBrief: () => Promise.resolve(isAnother) };
};

const over = (board: Board, { shown = {}, ...changes }: Changes = {}) => {
  const { evaluator, asked } = standIn(shown);
  return { asked, dependencies: { board, now: () => NOW, toolRoot: "/tool", evaluator, candidates: candidates(), ...changes } };
};

const folderOf = (answer: string): string => /proposal: (.+)$/m.exec(answer)?.[1] as string;
const textIn = (answer: string, name: string): string => readFileSync(join(folderOf(answer), name), "utf8");
const proposalIn = (answer: string): Proposal => JSON.parse(textIn(answer, "proposal.json")) as Proposal;
const outcomeIn = (board: Board) => {
  const end = endOf(board);
  return [end?.verdict, end?.costUsd, end?.ran];
};
const endOf = (board: Board) => attemptsOf(readLedger(board.stateDir)).at(-1)?.end;

test("a gain on 20 held-out cases qualifies, on no development case and no ticket of the evidence, and the folder says it all", async () => {
  const { board } = repeatedFailure();
  const { asked, dependencies } = over(board);
  const answer = await propose(askFor(), dependencies);
  assert.match(answer, /^qualified: better\n/);
  assert.equal(asked[0].cases.length, 20);
  assert.ok(asked[0].cases.every((key) => key.startsWith("H-")));
  assert.deepEqual([asked[0].base, asked[0].candidate, asked[0].repo, asked[0].maxUsd], ["b", "c", "/clone", 100]);
  const folder = folderOf(answer);
  assert.deepEqual(readdirSync(folder).toSorted((one, two) => one.localeCompare(two)), ["patch.diff", "plan.json", "proposal.json", "proposal.md", "report.md", "results.json"]);
  assert.deepEqual(proposalIn(answer).evidence, EVIDENCE);
  const words = textIn(answer, "proposal.md");
  for (const part of ["## Hypothesis", "Checking each criterion", "none of which is a case here: T-1, T-2, T-3", "| H-1 | 0% | 100% |", "## Limitations", "$120.00", "## Rollback"]) assert.ok(words.includes(part), part);
  assert.deepEqual(outcomeIn(board), ["qualified", 120, undefined]);
  assert.match(textIn(answer, "report.md"), /better/);
});

test("worse, a tie, a broken limit, a cancelled run and simulated results each end under their own name", async () => {
  const same = ["baseline", "candidate"] as const;
  const ends: [Shown, number | null, RegExp][] = [
    [{ passing: ["baseline"] }, 100, /^rejected: worse\n/],
    [{ passing: same }, 100, /^inconclusive: no useful difference\n/],
    [{ passing: [] }, 100, /^inconclusive: no useful difference\n/],
    [{ candidateCost: 2 }, 100, /^rejected: a broken limit: the median cost/],
    [{ isCancelled: true }, 100, /^inconclusive: interrupted\n/],
    [{}, null, /^simulated: simulated: better\n/],
  ];
  for (const [shown, maxUsd, expected] of ends) {
    const { board } = repeatedFailure(60);
    assert.match(await propose(askFor({ maxUsd }), over(board, { shown }).dependencies), expected);
  }
});

test("a plan laxer than the default never qualifies", async () => {
  const { root, board } = repeatedFailure();
  const plan = join(root, "plan.json");
  writeFileSync(plan, JSON.stringify({ version: 1, primaryMetric: "held-out-pass-rate", minimumImprovement: 0.1, minimumCases: 19, trialsPerCase: 3, maxMedianCostRise: 0.2 }));
  assert.match(await propose(askFor({ plan }), over(board).dependencies), /^inconclusive: better, under a plan laxer than default-plan\.json\n/);
});

/** What an attempt under the plan `fields` answers. */
async function triedUnder(fields: object): Promise<string> {
  const { root, board } = repeatedFailure();
  const plan = join(root, "plan.json");
  writeFileSync(plan, JSON.stringify(fields));
  return propose(askFor({ plan }), over(board).dependencies);
}

test("each field of a plan is held to the default's, a ceiling from above and a floor from below", async () => {
  const strictest = { version: 1, primaryMetric: "held-out-pass-rate", minimumImprovement: 0.1, minimumCases: 20, trialsPerCase: 3, maxMedianCostRise: 0.2 };
  const ends: [Partial<typeof strictest>, RegExp][] = [
    [{ maxMedianCostRise: 0.1 }, /^qualified/], [{ maxMedianCostRise: 100 }, /^inconclusive/], [{ minimumImprovement: 0.05 }, /^inconclusive/], [{ trialsPerCase: 2 }, /^inconclusive/],
  ];
  for (const [change, expected] of ends) assert.match(await triedUnder({ ...strictest, ...change }), expected, JSON.stringify(change));
});

test("briefs that cannot be written end the attempt with no trial, so nothing waits or counts", async () => {
  const { board } = repeatedFailure();
  const broken = { ...candidates(), writesAnotherBrief: () => Promise.reject(new Error("no arm")) };
  assert.match(await propose(askFor(), over(board, { candidates: broken }).dependencies), /^inconclusive: the briefs could not be written: no arm\n/);
  assert.equal(endOf(board)?.ran, false);
  const changed = over(board, { now: () => NOW + 1, candidates: candidates({ candidate: "c2" }) });
  assert.match(await propose(askFor(), changed.dependencies), /^qualified/);
});

test("a case that cannot be read refuses the attempt before its start line", async () => {
  const { board } = repeatedFailure();
  mkdirSync(join(casesDirectory(board.stateDir), "half"));
  await assert.rejects(propose(askFor(), over(board).dependencies), /there is no case half/);
  assert.deepEqual(readLedger(board.stateDir), []);
});

test("the end line is on the ledger even when the folder's files cannot be written", async () => {
  const { board } = repeatedFailure();
  const { dependencies } = over(board);
  const evaluator = { ...dependencies.evaluator, run: async (ask: EvaluationAsk) => {
    mkdirSync(join(ask.folder, "proposal.md"));
    return dependencies.evaluator.run(ask);
  } };
  await assert.rejects(propose(askFor(), { ...dependencies, evaluator }), /EISDIR/);
  assert.equal(endOf(board)?.verdict, "qualified");
});

test("the same words are the same patch wherever they are added", async () => {
  const { board } = repeatedFailure();
  await propose(askFor(), over(board, { candidates: candidates({ passage: "Check a. " }) }).dependencies);
  for (const passage of ["a. Check ", " Check a."]) {
    const again = over(board, { now: () => NOW + 8 * 86_400_000, candidates: candidates({ passage }) }).dependencies;
    await assert.rejects(propose(askFor(), again), /already tried/, passage);
  }
});

test("too few cases and equal briefs stop before any trial, and make nothing wait or count", async () => {
  const few = repeatedFailure(19);
  const { asked, dependencies } = over(few.board);
  const answer = await propose(askFor(), dependencies);
  assert.match(answer, /^inconclusive: too few cases: 19 holdout cases are free of the evidence, and the plan asks at least 20\n/);
  assert.equal(asked.length, 0);
  assert.equal(endOf(few.board)?.ran, false);
  const results = join(folderOf(answer), "results.json");
  assert.ok(!existsSync(results));
  assert.match(textIn(answer, "proposal.md"), /No trial ran\. Holdout cases free of the evidence: 19\./);
  const enough = repeatedFailure();
  const equal = over(enough.board, { candidates: candidates({ isAnother: false }) });
  assert.match(await propose(askFor(), equal.dependencies), /^inconclusive: not exercised/);
  assert.equal(equal.asked.length, 0);
  const changed = over(enough.board, { now: () => NOW + 1, candidates: candidates({ candidate: "c2" }) });
  assert.match(await propose(askFor(), changed.dependencies), /^qualified/);
});

test("an evaluation that throws ends inconclusive with its cost unknown, and the attempt counts", async () => {
  const { board } = repeatedFailure();
  const failing = over(board).dependencies;
  const evaluator = { ...failing.evaluator, run: () => Promise.reject(new Error("the box broke")) };
  assert.match(await propose(askFor(), { ...failing, evaluator }), /^inconclusive: the evaluation failed: the box broke\n/);
  assert.equal(endOf(board)?.costUsd, null);
  await assert.rejects(propose(askFor(), over(board, { now: () => NOW + 1 }).dependencies), /already tried on this problem/);
});

test("one live attempt a week and no second try of a patch, while a simulated one is held back by neither", async () => {
  const { board } = repeatedFailure();
  await propose(askFor(), over(board).dependencies);
  const later = { now: () => NOW + 1 };
  const other = over(board, { ...later, candidates: candidates({ passage: "Another passage." }) }).dependencies;
  await assert.rejects(propose(askFor(), other), /1 live attempts started in the last 7 days, and 1 may/);
  await assert.rejects(propose(askFor(), over(board, later).dependencies), /already tried/);
  assert.match(await propose(askFor({ maxUsd: null }), over(board, later).dependencies), /^simulated/);
  assert.equal(attemptsOf(readLedger(board.stateDir)).length, 2);
  assert.equal(readdirSync(improvementsDirectory(board.stateDir), { withFileTypes: true }).filter((entry) => entry.isDirectory()).length, 2);
});

test("what cannot be tried is refused before anything is written", async () => {
  const { board } = repeatedFailure();
  const { dependencies } = over(board);
  await assert.rejects(propose(askFor({ fingerprint: "send-back:nothing" }), dependencies), /no problem send-back:nothing in the period/);
  await assert.rejects(propose(askFor({ fingerprint: "send-back:other" }), dependencies), /no problem send-back:other/);
  await assert.rejects(propose(askFor(), { ...dependencies, evaluator: standIn({}, "live runs are off").evaluator }), /live runs are off/);
  assert.ok(!existsSync(improvementsDirectory(board.stateDir)));
  const refused = { ...dependencies, candidates: { ...candidates(), make: () => { throw new Error("the patch does more than add one passage"); } } };
  await assert.rejects(propose(askFor(), refused), /more than add one passage/);
  assert.deepEqual(readdirSync(improvementsDirectory(board.stateDir)), []);
});

test("while an attempt is under way another is refused", async () => {
  const { board } = repeatedFailure();
  const release = heldElsewhere(board.stateDir);
  await assert.rejects(propose(askFor(), over(board).dependencies), /another attempt is under way \(pid \d+\)/);
  release();
  assert.match(await propose(askFor(), over(board).dependencies), /^qualified/);
});

test("a live attempt that ran no trial is not made again until its patch, cases or plan change, while a simulated one still is", async () => {
  const { root, board } = repeatedFailure(19);
  let later = NOW;
  const again = (changes = {}) => {
    later += 1;
    const at = later;
    return over(board, { now: () => at, ...changes }).dependencies;
  };
  await propose(askFor({ maxUsd: null }), over(board).dependencies);
  assert.match(await propose(askFor(), again()), /^inconclusive: too few cases/);
  await assert.rejects(propose(askFor(), again()), /nothing has changed since attempt \S+, which ran no trial: too few cases: 19/);
  assert.equal(readLedger(board.stateDir).length, 4);
  assert.match(await propose(askFor({ maxUsd: null }), again()), /^inconclusive: too few cases/);
  const moved = again({ candidates: candidates({ candidate: "c2" }) });
  assert.match(await propose(askFor(), moved), /^inconclusive: too few cases/);
  const plan = join(root, "plan.json");
  const stricter = { version: 1, primaryMetric: "held-out-pass-rate", minimumImprovement: 0.1, minimumCases: 21, trialsPerCase: 3, maxMedianCostRise: 0.2 };
  writeFileSync(plan, JSON.stringify(stricter));
  assert.match(await propose(askFor({ plan }), again()), /^inconclusive: too few cases/);
  writeCase(board.stateDir, "H-20", "holdout");
  assert.match(await propose(askFor(), again()), /^qualified/);
});
