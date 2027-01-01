/**
 * `atomaut improve propose` (HEY-642): one attempt at one repeated problem. What refuses it is read before the ledger is written; from its start line on it ends with a verdict, or, killed,
 * stands as interrupted and counts against the limits. Nothing is published.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { messageOf } from "../../lib/attempt.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { compareResults } from "../../ticket-eval/compare-results.ts";
import { parsePlan } from "../../ticket-eval/plan.ts";
import { renderMarkdown } from "../../ticket-eval/report.ts";
import { DAY_MS } from "../retro-figures/record.ts";
import { makeCandidate, writesAnotherBrief } from "./candidate.ts";
import { evidenceTickets, heldOutCases } from "./cases.ts";
import { lockAttempt, makeFolder, removeFolder, removeWork, WORK_DIR } from "./folders.ts";
import { appendLedger, attemptsOf, readLedger, refusalOf, weeklyRefusal } from "./ledger.ts";
import type { Attempt, Candidate as CandidatePatch, Mode } from "./ledger.types.ts";
import { proposalText } from "./proposal-text.ts";
import type { Attempting, Candidates, Chosen, Judged, Outcome, Place, Proposal, ProposalAsk, ProposeDependencies, Started, Trials } from "./propose.types.ts";
import { rankingOf } from "./rank.ts";
import type { RankedProblem, RankInput } from "./rank.types.ts";
import { readRankInput } from "./sources.ts";
import { costOf, endingOf } from "./verdict.ts";
import type { Ending } from "./verdict.types.ts";

/** The live attempts in any 7 days. */
export const LIVE_PER_WEEK = 1;

const REAL_CANDIDATES: Candidates = { make: makeCandidate, writesAnotherBrief };

const DEFAULT_PLAN_FILE = new URL("../../ticket-eval/default-plan.json", import.meta.url);

/** Tries the patch of `ask` with `dependencies` and answers what came of it, in words. THROWS on an attempt that is refused. */
export async function propose(ask: ProposalAsk, dependencies: ProposeDependencies): Promise<string> {
  const attempting = await attemptingOf(ask, dependencies);
  const release = lockAttempt(dependencies.board.stateDir);
  try {
    return await attemptAt(attempting);
  } finally {
    release();
  }
}

/** Everything that can refuse `ask` before a folder is made, read through `dependencies`. */
async function attemptingOf(ask: ProposalAsk, dependencies: ProposeDependencies): Promise<Attempting> {
  const refusal = dependencies.evaluator.refusal(ask.maxUsd !== null);
  if (refusal !== null) throw new Error(refusal);
  const planText = readFileSync(ask.plan ?? DEFAULT_PLAN_FILE, "utf8");
  const plan = parsePlan(planText);
  const chosen = await chosenProblem(ask, dependencies);
  const evidence = evidenceTickets(chosen.problem, chosen.input);
  return { ask, dependencies, plan, planText, chosen, evidence, cases: heldOutCases(dependencies.board.stateDir, evidence) };
}

/** The ranked problem `fingerprint` of the `days` before `now` on `board`, with what the ranking was worked out from. THROWS when it is not one. */
async function chosenProblem({ fingerprint, days }: ProposalAsk, { board, now }: ProposeDependencies): Promise<Chosen> {
  const until = now();
  const { input } = await readRankInput(board, until - days * DAY_MS, until);
  return { problem: rankedProblem(input, fingerprint), input };
}

function rankedProblem(input: RankInput, fingerprint: string): RankedProblem {
  const { ranked, notRanked } = rankingOf(input);
  const problem = ranked.find((each) => each.fingerprint === fingerprint);
  if (problem !== undefined) return problem;
  const why = notRanked.find((each) => each.fingerprint === fingerprint)?.why;
  throw new Error(why === undefined ? `no problem ${fingerprint} in the period: see \`atomaut improve rank\`` : `${fingerprint} is not ranked: ${why}`);
}

/** Makes the folder of the attempt `attempting` asks for, which is removed again when the attempt is refused. */
async function attemptAt(attempting: Attempting): Promise<string> {
  const { now, board: { stateDir } } = attempting.dependencies;
  const id = `${new Date(now()).toISOString().replaceAll(/[.:]/g, "-")}-${process.pid}`;
  const place: Place = { id, folder: makeFolder(stateDir, id) };
  const tried = startedIn(attempting, place);
  try {
    return await finishAttempt(attempting, tried);
  } finally {
    removeWork(place.folder);
  }
}

/** The candidate of `attempting`, made in its folder at `place`, once its start line is written. The folder is removed when either is refused. */
function startedIn(attempting: Attempting, place: Place): Started {
  try {
    return startAttempt(attempting, place);
  } catch (error) {
    removeFolder(place.folder);
    throw error;
  }
}

const candidatesOf = ({ candidates = REAL_CANDIDATES }: ProposeDependencies): Candidates => candidates;

const modeOf = ({ maxUsd }: ProposalAsk): Mode => (maxUsd === null ? "simulated" : "live");

/** Makes the candidate of `attempting` in `folder` and writes the start line of the attempt `id`, unless the limits refuse a live one. */
function startAttempt(attempting: Attempting, { id, folder }: Place): Started {
  const { ask, dependencies, chosen } = attempting;
  const made = candidatesOf(dependencies).make({ source: ask.repo ?? dependencies.toolRoot, patch: ask.patch, work: join(folder, WORK_DIR) });
  const candidate = { fingerprint: chosen.problem.fingerprint, patchHash: wordsHash(made.passage) };
  const { board: { stateDir }, now } = dependencies;
  const mode = modeOf(ask);
  const refusal = mode === "live" ? liveRefusal(attemptsOf(readLedger(stateDir)), candidate, now()) : null;
  if (refusal !== null) throw new Error(refusal);
  appendLedger(stateDir, { v: 1, kind: "start", id, at: now(), ...candidate, base: made.base, mode });
  return { id, folder, made };
}

/**
 * The name of an added `passage`. Where in a text it was added turns its characters round (`a. Check ` for `Check a. `), so the hash is of the turn that sorts first.
 */
function wordsHash(passage: string): string {
  const turns = Array.from(passage, (_, at) => `${passage.slice(at)}${passage.slice(0, at)}`.trim());
  return createHash("sha256").update(turns.toSorted(compareCodeUnits)[0]).digest("hex");
}

const liveRefusal = (attempts: readonly Attempt[], candidate: CandidatePatch, now: number): string | null =>
  refusalOf(attempts, candidate, now) ?? weeklyRefusal(attempts, now, LIVE_PER_WEEK);

/** Runs what is left of `attempting` after the start line of `tried`, writes its end line and then its folder, and answers them in words. */
async function finishAttempt(attempting: Attempting, tried: Started): Promise<string> {
  const { dependencies, planText } = attempting;
  const { folder, made } = tried;
  writeTried(folder, planText, made.diff);
  const outcome = await outcomeOf(attempting, tried);
  const proposal = proposalOf(attempting, tried, outcome);
  endAttempt(dependencies.board.stateDir, proposal, { isRun: outcome.ran });
  writeProposal(folder, proposal, { outcome, plan: attempting.plan });
  return `${proposal.verdict}: ${proposal.reason}\nproposal: ${folder}`;
}

/**
 * What `proposal.json` says of an attempt: what was asked (`ask`) of the problem `chosen`, through `dependencies`, on its `cases` with the `evidence` left out, the candidate `made` of the
 * attempt `id`, and what the outcome says: `verdict`, `reason` and `costUsd`.
 */
function proposalOf({ ask, dependencies, chosen, cases, evidence }: Attempting, { id, made }: Started, { verdict, reason, costUsd }: Outcome): Proposal {
  const { fingerprint, label, tickets } = chosen.problem;
  return {
    v: 1, id, at: dependencies.now(), problem: { fingerprint, label, tickets: tickets.length }, hypothesis: ask.hypothesis,
    base: made.base, candidate: made.candidate, path: made.path, mode: modeOf(ask), verdict, reason, costUsd, cases, evidence,
  };
}

/** Writes the end line under `stateDirectory` from a proposal's `id`, `at`, `verdict`, `reason` and `costUsd`; `isRun` is whether any trial was started. */
function endAttempt(stateDirectory: string, { id, at, verdict, reason, costUsd }: Proposal, { isRun }: Trials): void {
  appendLedger(stateDirectory, { v: 1, kind: "end", id, at, verdict, reason, costUsd, ...(!isRun && { ran: false }) });
}

/** Keeps what the attempt is tried with in `folder`: `planText`, the text of the plan, and the `diff`. */
function writeTried(folder: string, planText: string, diff: string): void {
  writeFileSync(join(folder, "plan.json"), planText);
  writeFileSync(join(folder, "patch.diff"), diff);
}

function writeProposal(folder: string, proposal: Proposal, { outcome, plan }: Judged): void {
  const comparison = outcome.results === undefined ? null : compareResults(outcome.results, plan);
  if (comparison !== null) {
    writeFileSync(join(folder, "results.json"), `${JSON.stringify(outcome.results, null, 2)}\n`);
    writeFileSync(join(folder, "report.md"), renderMarkdown(comparison));
  }
  writeFileSync(join(folder, "proposal.json"), `${JSON.stringify(proposal, null, 2)}\n`);
  writeFileSync(join(folder, "proposal.md"), proposalText(proposal, comparison));
}

/** What the candidate `tried` came to in the attempt `attempting`: stopped before any trial, or judged by the evaluation. */
async function outcomeOf(attempting: Attempting, tried: Started): Promise<Outcome> {
  const { plan: { minimumCases }, cases: { length } } = attempting;
  return length < minimumCases ? notRun(`too few cases: ${length} holdout cases are free of the evidence, and the plan asks at least ${minimumCases}`) : evaluatedOrFailed(attempting, tried);
}

async function evaluatedOrFailed(attempting: Attempting, tried: Started): Promise<Outcome> {
  const stopped = await stoppedByBriefs(attempting, tried);
  return stopped ?? evaluationOrFailure(attempting, tried);
}

async function evaluationOrFailure(attempting: Attempting, tried: Started): Promise<Outcome> {
  try {
    return await evaluated(attempting, tried);
  } catch (error) {
    return { verdict: "inconclusive", reason: `the evaluation failed: ${messageOf(error)}`, costUsd: null, ran: true };
  }
}

/** Why no trial is run on the candidate `made` in `folder`, asked with `dependencies`: its two briefs are the same, or could not be written; null when they differ. */
async function stoppedByBriefs({ dependencies }: Attempting, { folder, made }: Started): Promise<Outcome | null> {
  try {
    const isAnother = await candidatesOf(dependencies).writesAnotherBrief({ made, work: join(folder, WORK_DIR), modules: join(dependencies.toolRoot, "node_modules") });
    return isAnother ? null : notRun("not exercised: both versions write the same brief");
  } catch (error) {
    return notRun(`the briefs could not be written: ${messageOf(error)}`);
  }
}

/** Has the evaluator of `attempting` run its `cases` on the candidate `made`, keeping the results in `folder`. */
async function evaluated(attempting: Attempting, { folder, made }: Started): Promise<Outcome> {
  const { ask, dependencies, cases } = attempting;
  const { results, isCancelled } = await dependencies.evaluator.run({
    repo: made.clone, base: made.base, candidate: made.candidate, cases, hypothesis: ask.hypothesis, plan: join(folder, "plan.json"), folder, maxUsd: ask.maxUsd,
  });
  const ending: Ending = isCancelled ? { verdict: "inconclusive", reason: "interrupted" } : endingOf(compareResults(results, attempting.plan), parsePlan(readFileSync(DEFAULT_PLAN_FILE, "utf8")));
  return { ...ending, results, costUsd: costOf(results), ran: true };
}

const notRun = (reason: string): Outcome => ({ verdict: "inconclusive", reason, costUsd: 0, ran: false });
