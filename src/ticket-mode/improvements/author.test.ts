/** HEY-642: `improve propose` with no patch. The model, the candidate and the evaluator stand in. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { ExecResult } from "../../plugins/manifest.ts";
import { writeLessons } from "../retro/lessons-store.ts";
import type { Changes } from "./author.test.types.ts";
import { answeredBy, questionFor } from "./author.ts";
import type { Author, AuthorAsk } from "./author.types.ts";
import { improvementsDirectory } from "./folders.ts";
import { attemptsOf, readLedger } from "./ledger.ts";
import { askFor, EVIDENCE, NOW, repeatedFailure, standIn } from "./propose.test.support.ts";
import { propose } from "./propose.ts";
import type { Candidates, Proposal, ProposalAsk, ProposeDependencies } from "./propose.types.ts";
import type { Board } from "./sources.types.ts";

const DRAFT = { after: "the sentence", add: "Check each one.", hypothesis: "Fewer acceptance misses." };
const ON = { enabled: true, maxUsd: 50 };

function printed(reply: string, costUsd = 0.5): ExecResult {
  const result = { type: "result", is_error: false, result: reply, total_cost_usd: costUsd };
  return { status: 0, stdout: JSON.stringify(result), stderr: "" };
}

const soon = () => NOW + 1;
const DRAFTED = printed(JSON.stringify(DRAFT));

const modelled = (board: Board, improvements: object | "absent") => writeFileSync(board.hostPath, JSON.stringify(improvements === "absent" ? {} : { tickets: { improvements } }));

const modelAsk = (changes: Partial<ProposalAsk> = {}) => askFor({ patch: null, hypothesis: "", ...changes });

const folderOf = (answer: string): string => /proposal: (.+)$/m.exec(answer)?.[1] as string;
const textIn = (answer: string, name: string): string => readFileSync(join(folderOf(answer), name), "utf8");
const proposalIn = (answer: string): Proposal => JSON.parse(textIn(answer, "proposal.json")) as Proposal;
const lastEnd = (board: Board) => attemptsOf(readLedger(board.stateDir)).at(-1)?.end;

/** That an attempt under `improvements` with `maxUsd` is refused as `refusal` says, with no model asked and no folder made. */
async function assertRefusedUnasked(improvements: object | "absent", maxUsd: number | null, refusal: RegExp): Promise<void> {
  const { board } = repeatedFailure();
  const { dependencies, questions } = over(board, { improvements });
  await assert.rejects(propose(modelAsk({ maxUsd }), dependencies), refusal);
  assert.equal(questions.length, 0);
  assert.ok(!existsSync(improvementsDirectory(board.stateDir)));
}

/** Dependencies over `board`, whose host file holds `improvements`, with a model that prints `answer` and calls `whenAsked` first; `changes` are the dependencies a test gives itself. */
function over(board: Board, { improvements = ON, answer = DRAFTED, whenAsked = () => {}, ...changes }: Changes = {}) {
  modelled(board, improvements);
  const { evaluator, asked } = standIn();
  const questions: AuthorAsk[] = [];
  const author: Author = (ask) => {
    questions.push(ask);
    whenAsked();
    return Promise.resolve(answer);
  };
  const dependencies: ProposeDependencies = { board, now: () => NOW, toolRoot: "/tool", evaluator, author, candidates: candidates(), ...changes };
  return { dependencies, asked, questions };
}

function candidates({ isAnother = true, refusal = "" } = {}): Candidates {
  const made = { clone: "/clone", base: "b", candidate: "c", path: "src/ticket-mode/worker-files/work-brief.ts", passage: DRAFT.add, diff: "the diff\n" };
  const insert = () => {
    if (refusal !== "") throw new Error(refusal);
    return made;
  };
  return { make: () => made, open: () => ({ clone: "/clone", base: "b", brief: "THE BRIEF SOURCE" }), insert, writesAnotherBrief: () => Promise.resolve(isAnother) };
}

test("with the setting absent, off or a simulated attempt, no model is asked and nothing is written", async () => {
  await assertRefusedUnasked("absent", 100, /only while tickets\.improvements\.enabled/);
  await assertRefusedUnasked({ maxUsd: 5 }, 100, /enabled is true/);
  await assertRefusedUnasked(ON, null, /only on a live attempt/);
});

test("a model's patch is tried on what its question left of the setting's limit, and the proposal says who wrote it", async () => {
  const { board } = repeatedFailure();
  const { dependencies, asked, questions } = over(board);
  const answer = await propose(modelAsk({ maxUsd: 100 }), dependencies);
  assert.match(answer, /^qualified: better\n/);
  assert.deepEqual([questions[0].maxUsd, asked[0].maxUsd, asked[0].hypothesis], [2, 49.5, DRAFT.hypothesis]);
  const proposal = proposalIn(answer);
  assert.deepEqual([proposal.writer, proposal.hypothesis, proposal.candidate, proposal.costUsd], ["model", DRAFT.hypothesis, "c", 120.5]);
  assert.match(textIn(answer, "proposal.md"), /a model wrote, with the hypothesis/);
  assert.equal(attemptsOf(readLedger(board.stateDir))[0].patchHash.length, 64);
});

test("--max-usd under the setting's limit is what the attempt spends", async () => {
  const { board } = repeatedFailure();
  const { dependencies, asked, questions } = over(board);
  await propose(modelAsk({ maxUsd: 1.5 }), dependencies);
  assert.deepEqual([questions[0].maxUsd, asked[0].maxUsd], [1.5, 1]);
});

test("the setting's limit also lowers what a person's patch may spend, and perWeek counts for it", async () => {
  const { board } = repeatedFailure();
  const first = over(board, { improvements: { ...ON, perWeek: 2 } });
  await propose(askFor(), first.dependencies);
  assert.equal(first.asked[0].maxUsd, 50);
  const second = over(board, { improvements: { ...ON, perWeek: 2 }, now: soon });
  const made = candidates().make({ source: "", patch: "", work: "" });
  const other = { ...candidates(), make: () => ({ ...made, passage: "Another." }) };
  assert.match(await propose(askFor(), { ...second.dependencies, candidates: other }), /^qualified/);
});

test("the question holds the problem and the brief, and no case, no evidence ticket and no path of the board", async () => {
  const { board, root } = repeatedFailure();
  const { dependencies, questions } = over(board);
  await propose(modelAsk(), dependencies);
  const [{ prompt }] = questions;
  for (const part of ["send-back:acceptance", "in 3 tickets of the last 28 days", "THE BRIEF SOURCE"]) assert.ok(prompt.includes(part), part);
  for (const part of ["H-1", "D-1", "T-1", root, board.stateDir]) assert.ok(!prompt.includes(part), part);
});

test("a lesson's text is in the question", () => {
  const problem = { fingerprint: "lesson:app:L1", label: "a lesson", tickets: ["T-1"], deltas: { minutes: null, rounds: null, dollars: null }, score: null, shares: [] };
  assert.match(questionFor({ problem, lesson: "Run the checks.", days: 7, brief: "" }), /The lesson written about it: Run the checks\./);
});

/** That a model's attempt with `changes` ends for `reason` with no trial, costs what the question did and makes its problem wait. */
async function assertEndsAsked(changes: Changes, reason: RegExp): Promise<void> {
  const { board } = repeatedFailure();
  const { dependencies, asked } = over(board, changes);
  assert.match(await propose(modelAsk(), dependencies), reason);
  assert.equal(asked.length, 0);
  assert.deepEqual([lastEnd(board)?.verdict, lastEnd(board)?.costUsd, lastEnd(board)?.ran], ["inconclusive", 0.5, undefined]);
  const later = over(board, { now: soon });
  await assert.rejects(propose(modelAsk(), later.dependencies), /this problem waits until/);
}

test("an answer that cannot be read or a sentence that is not there once ends the attempt, with its cost, and it counts", async () => {
  await assertEndsAsked({ answer: printed("no json here") }, /the model gave no answer that could be read/);
  await assertEndsAsked({ answer: printed(JSON.stringify({ after: "x", add: " " })) }, /no answer that could be read/);
  await assertEndsAsked({ candidates: candidates({ refusal: "the sentence to insert after is in the brief never, and must be there once" }) }, /in the brief never/);
  await assertEndsAsked({ candidates: candidates({ isAnother: false }) }, /not exercised/);
});

test("an attempt with no patch keeps the answer and says none was made", async () => {
  const { board } = repeatedFailure();
  const answer = await propose(modelAsk(), over(board, { answer: printed("no json here") }).dependencies);
  assert.match(textIn(answer, "answer.txt"), /no json here/);
  assert.match(textIn(answer, "proposal.md"), /No patch was made to/);
  assert.equal(proposalIn(answer).candidate, null);
});

test("a model that writes a patch already tried has its attempt end with no trial", async () => {
  const { board } = repeatedFailure();
  await propose(askFor(), over(board).dependencies);
  const later = over(board, { improvements: { ...ON, perWeek: 9 }, now: soon });
  assert.match(await propose(modelAsk(), later.dependencies), /^inconclusive: this patch was already tried on this problem/);
  assert.equal(later.asked.length, 0);
});

test("a question that does not say its cost is taken to have used its limit, and the cost stays unknown", async () => {
  const { board } = repeatedFailure();
  const silent = { status: 0, stdout: JSON.stringify({ result: JSON.stringify(DRAFT) }), stderr: "" };
  const { dependencies, asked } = over(board, { answer: silent });
  await propose(modelAsk(), dependencies);
  assert.equal(asked[0].maxUsd, 48);
  assert.equal(lastEnd(board)?.costUsd, null);
});

test("a question that used all the attempt may spend leaves no trial to run", async () => {
  const { board } = repeatedFailure();
  const { dependencies, asked } = over(board, { answer: printed(JSON.stringify(DRAFT), 1) });
  assert.match(await propose(modelAsk({ maxUsd: 1 }), dependencies), /used all the attempt may spend/);
  assert.equal(asked.length, 0);
});

/** That writing `off` to the host file while the model is asked stops the evaluation of an attempt that still counts. */
async function assertStoppedBySwitch(off: object): Promise<void> {
  const { board } = repeatedFailure();
  const { dependencies, asked } = over(board, { whenAsked: () => modelled(board, off) });
  assert.match(await propose(modelAsk(), dependencies), /^inconclusive: tickets\.improvements\.enabled was turned off/);
  assert.equal(asked.length, 0);
  assert.equal(lastEnd(board)?.ran, undefined);
}

test("turning the switch off after the question stops the evaluation, and the attempt counts", async () => {
  await assertStoppedBySwitch({ enabled: false });
});

test("turning the switch off before the question asks nothing, and the same is not tried again until the inputs change", async () => {
  const { board } = repeatedFailure();
  let reads = 0;
  const settings = () => (reads++ === 0 ? { ...ON, draftPulls: false, perWeek: 1 } : undefined);
  const off = over(board, { settings });
  assert.match(await propose(modelAsk(), off.dependencies), /was turned off/);
  assert.equal(off.questions.length, 0);
  assert.equal(lastEnd(board)?.ran, false);
  const again = over(board, { now: soon });
  await assert.rejects(propose(modelAsk(), again.dependencies), /nothing has changed since attempt/);
  assert.equal(again.questions.length, 0);
});

/** That a run of the model which answers `answer` spent nothing: the attempt counts against no limit. */
async function assertSpentNothing(answer: ExecResult): Promise<void> {
  const { board } = repeatedFailure();
  assert.match(await propose(modelAsk(), over(board, { answer }).dependencies), /^inconclusive: the model could not be asked/);
  assert.deepEqual([lastEnd(board)?.ran, lastEnd(board)?.costUsd], [false, 0]);
  assert.match(await propose(askFor(), over(board, { now: soon }).dependencies), /^qualified/);
}

test("a run that never started or says it cost nothing makes nothing wait and counts against no limit", async () => {
  await assertSpentNothing({ status: null, stdout: "", stderr: "", spawnError: "spawn claude ENOENT" });
  await assertSpentNothing(printed("no json", 0));
});

test("a run that was cut may have spent, so it counts and its cost is unknown", async () => {
  const { board } = repeatedFailure();
  const answer = { status: null, stdout: "", stderr: "", spawnError: "spawnSync claude ETIMEDOUT" };
  assert.match(await propose(modelAsk(), over(board, { answer }).dependencies), /no answer that could be read/);
  assert.deepEqual([lastEnd(board)?.ran, lastEnd(board)?.costUsd], [undefined, null]);
});

test("the model is started in an empty folder outside the board's, which is removed", async () => {
  const { board, root } = repeatedFailure();
  const { dependencies, questions } = over(board);
  await propose(modelAsk(), dependencies);
  const [{ cwd }] = questions;
  assert.ok(!cwd.startsWith(root) && !existsSync(cwd), cwd);
});

test("a setting that cannot be read after the question is named as that, not as turned off", async () => {
  const { board } = repeatedFailure();
  const { dependencies } = over(board, { whenAsked: () => modelled(board, { perweek: 1 }) });
  assert.match(await propose(modelAsk(), dependencies), /^inconclusive: tickets\.improvements could not be read: .*perweek/);
});

test("too few cases asks no model, and is not tried again until the cases change", async () => {
  const { board } = repeatedFailure(19);
  const { dependencies, questions } = over(board);
  assert.match(await propose(modelAsk(), dependencies), /^inconclusive: too few cases: 19/);
  assert.equal(questions.length, 0);
  await assert.rejects(propose(modelAsk(), over(board, { now: soon }).dependencies), /nothing has changed since attempt/);
});

test("the passage the model answered with is what is put in the brief", async () => {
  const { board } = repeatedFailure();
  const inserted: unknown[] = [];
  const stand = candidates();
  const recording: Candidates = { ...stand, insert: (opened, addition) => {
    inserted.push(addition);
    return stand.insert(opened, addition);
  } };
  await propose(modelAsk(), over(board, { candidates: recording }).dependencies);
  assert.deepEqual(inserted, [DRAFT]);
});

test("the text of the lesson that is the problem is asked about", async () => {
  const { board } = repeatedFailure();
  const runs = EVIDENCE.map((ticket) => `${ticket}@${NOW - 86_400_000}`);
  writeLessons(board.stateDir, "o/app", [{ id: "L1", text: "Run every criterion.", since: NOW, confirmedAt: NOW, runs }]);
  const { dependencies, questions } = over(board);
  await propose(modelAsk({ fingerprint: "lesson:o/app:L1" }), dependencies);
  assert.match(questions[0].prompt, /The lesson written about it: Run every criterion\./);
});

test("why a run never started is kept with what it printed", async () => {
  const { board } = repeatedFailure();
  const neverStarted = { status: null, stdout: "", stderr: "", spawnError: "spawn claude ENOENT" };
  const { dependencies } = over(board, { answer: neverStarted });
  const answer = await propose(modelAsk(), dependencies);
  assert.match(textIn(answer, "answer.txt"), /spawn claude ENOENT/);
});

test("what a run printed is read for its draft and its cost", () => {
  const drafted = JSON.stringify({ ...DRAFT, hypothesis: "Two\nlines." });
  const { stdout } = printed(`Here it is:\n\`\`\`json\n${drafted}\n\`\`\``);
  assert.deepEqual(answeredBy(stdout), { draft: { ...DRAFT, hypothesis: "Two lines." }, costUsd: 0.5 });
  assert.deepEqual(answeredBy(""), { draft: null, costUsd: null });
  const unplaced = JSON.stringify({ add: DRAFT.add, hypothesis: DRAFT.hypothesis });
  const { stdout: withoutAfter } = printed(unplaced);
  assert.equal(answeredBy(withoutAfter).draft, null);
  assert.equal(answeredBy('{"result":"x","total_cost_usd":1e999}').costUsd, null);
  assert.equal(answeredBy(JSON.stringify({ is_error: true, result: "x", total_cost_usd: 2 })).costUsd, 2);
});
