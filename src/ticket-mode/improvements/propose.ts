/**
 * `atomaut improve propose` (HEY-642): one attempt at one repeated problem. What refuses it is read before the ledger is written; from its start line on it ends with a verdict, or, killed,
 * stands as interrupted and counts against the limits. A model writes the patch when none is given (`written.ts`). Nothing is published.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { messageOf } from "../../lib/attempt.ts";
import { compareResults } from "../../ticket-eval/compare-results.ts";
import { parsePlan, planHash } from "../../ticket-eval/plan.ts";
import { DAY_MS } from "../retro-figures/record.ts";
import { DEFAULT_IMPROVEMENTS_PER_WEEK } from "../settings/setting-defaults.ts";
import { insertedCandidate, makeCandidate, openClone, writesAnotherBrief } from "./candidate.ts";
import type { MadeCandidate } from "./candidate.types.ts";
import { evidenceTickets, heldOutCases } from "./cases.ts";
import { lockAttempt, makeFolder, removeFolder, removeWork, WORK_DIR } from "./folders.ts";
import { appendLedger, attemptsOf, readLedger, refusalOf, unchangedRefusal, waitRefusal, weeklyRefusal } from "./ledger.ts";
import type { Attempt, Mode } from "./ledger.types.ts";
import { CHANGEABLE, wordsHash } from "./patch-check.ts";
import { keepDiff, keepPlan, keepProposal } from "./proposal-files.ts";
import type { Attempting, Candidates, Chosen, Drafted, Finished, From, Identity, Limits, LiveCandidate, Outcome, Place, Proposal, ProposalAsk, ProposeDependencies, Started, Trials, Trying } from "./propose.types.ts";
import { rankingOf } from "./rank.ts";
import type { RankedProblem, RankInput } from "./rank.types.ts";
import { readRankInput } from "./sources.ts";
import { costOf, endingOf } from "./verdict.ts";
import type { Ending } from "./verdict.types.ts";
import { ceilingNow, settingsNow, SWITCHED_OFF, tooFewCases, writtenPatch } from "./written.ts";

const REAL_CANDIDATES: Candidates = { make: makeCandidate, open: openClone, insert: insertedCandidate, writesAnotherBrief };

const DEFAULT_PLAN_FILE = new URL("../../ticket-eval/default-plan.json", import.meta.url);

/** Tries the patch of `ask`, or the one a model writes for it, with `dependencies` and answers what came of it, in words. THROWS on an attempt that is refused. */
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
  const limits = limitsFor(ask, dependencies);
  const planText = readFileSync(ask.plan ?? DEFAULT_PLAN_FILE, "utf8");
  const plan = parsePlan(planText);
  const chosen = await chosenProblem(ask, dependencies);
  const evidence = evidenceTickets(chosen.problem, chosen.input);
  return { ask, dependencies, plan, planText, chosen, evidence, cases: heldOutCases(dependencies.board.stateDir, evidence), ...limits };
}

/** What `ask` may spend and how often, by the setting read through `dependencies`. THROWS when a model may not write the patch, or no evaluation can be run. */
function limitsFor(ask: ProposalAsk, dependencies: ProposeDependencies): Pick<Attempting, "maxUsd" | "perWeek"> {
  const settings = settingsNow({ dependencies });
  const switched = settings?.enabled === true ? settings : null;
  const unwritable = switched === null ? offRefusal(ask) : simulatedRefusal(ask);
  const refusal = unwritable ?? dependencies.evaluator.refusal(ask.maxUsd !== null);
  if (refusal !== null) throw new Error(refusal);
  const maxUsd = ask.maxUsd === null ? null : Math.min(ask.maxUsd, switched?.maxUsd ?? ask.maxUsd);
  return { maxUsd, perWeek: switched?.perWeek ?? DEFAULT_IMPROVEMENTS_PER_WEEK };
}

/** With the switch off, why no model writes the `patch` that was left out; null when a person gave it. */
const offRefusal = ({ patch }: ProposalAsk): string | null =>
  (patch === null ? "a model writes a patch only while tickets.improvements.enabled is true in the host file: turn it on, or give --patch" : null);

/** With the switch on, why a model writes no `patch` on an attempt with no `maxUsd`, a simulated one; null otherwise. */
const simulatedRefusal = ({ patch, maxUsd }: ProposalAsk): string | null =>
  (patch === null && maxUsd === null ? "a model writes a patch only on a live attempt, since asking it costs money: add --live --max-usd=<n>" : null);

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
  const started = startedIn(attempting, place);
  try {
    return await finishAttempt(attempting, started);
  } finally {
    removeWork(place.folder);
  }
}

/** The start of `attempting` in its folder at `place`, once its start line is written. The folder is removed when either is refused. */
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

/** Makes what `attempting` starts from in `folder` and writes the start line of the attempt `id`, unless the limits refuse a live one. */
function startAttempt(attempting: Attempting, { id, folder }: Place): Started {
  const { ask, dependencies, chosen } = attempting;
  const from = fromOf(attempting, folder);
  const { base, revision, patchHash } = identityOf(from);
  const candidate = { fingerprint: chosen.problem.fingerprint, patchHash };
  const inputs = inputsHash(attempting, revision);
  const { board: { stateDir }, now } = dependencies;
  const mode = modeOf(ask);
  if (mode === "live") refuseLimited(attempting, { ...candidate, inputs });
  appendLedger(stateDir, { v: 1, kind: "start", id, at: now(), ...candidate, base, mode });
  return { id, folder, from, base, inputs };
}

/** A person's candidate made in `folder` from what `ask` names, or the clone a model will write its patch in, by the candidates of `dependencies`. */
function fromOf({ ask, dependencies }: Attempting, folder: string): From {
  const where = { source: ask.repo ?? dependencies.toolRoot, work: join(folder, WORK_DIR) };
  const candidates = candidatesOf(dependencies);
  return ask.patch === null ? { opened: candidates.open(where) } : { made: candidates.make({ ...where, patch: ask.patch }) };
}

/** What `from` is known by: its base, the commit it is so far and its patch, which a model has not written yet. */
function identityOf(from: From): Identity {
  if ("made" in from) return { base: from.made.base, revision: from.made.candidate, patchHash: wordsHash(from.made.passage) };
  return { base: from.opened.base, revision: from.opened.base, patchHash: "" };
}

/** THROWS why the live `candidate` may not be tried now, by the ledger that `dependencies` name and `perWeek` attempts a week. */
function refuseLimited({ dependencies, perWeek }: Attempting, candidate: LiveCandidate): void {
  const { board: { stateDir }, now } = dependencies;
  const refusal = liveRefusal(attemptsOf(readLedger(stateDir)), candidate, { now: now(), perWeek });
  if (refusal !== null) throw new Error(refusal);
}

/** The name of what an attempt is made of: the commit `revision`, which holds the base and a person's patch, and the `cases` and `plan` it is tried on. */
const inputsHash = ({ cases, plan }: Attempting, revision: string): string =>
  createHash("sha256").update(JSON.stringify([revision, cases, planHash(plan)])).digest("hex");

function liveRefusal(attempts: readonly Attempt[], candidate: LiveCandidate, { now, perWeek }: Limits): string | null {
  const { fingerprint, patchHash, inputs } = candidate;
  const held = patchHash === "" ? waitRefusal(attempts, fingerprint, now) : refusalOf(attempts, candidate, now);
  return unchangedRefusal(attempts, fingerprint, inputs) ?? held ?? weeklyRefusal(attempts, now, perWeek);
}

/** Runs what is left of `attempting` after the start line of `started`, writes its end line and then its folder, and answers them in words. */
async function finishAttempt(attempting: Attempting, started: Started): Promise<string> {
  const { dependencies, planText } = attempting;
  const { folder, inputs } = started;
  keepPlan(folder, planText);
  const finished = await finishedOf(attempting, started);
  const { outcome } = finished;
  const proposal = proposalOf(attempting, started, finished);
  endAttempt(dependencies.board.stateDir, proposal, { isRun: outcome.ran, ...(!outcome.isRepeatable && { inputs }) });
  keepProposal(folder, proposal, { outcome, plan: attempting.plan });
  return `${proposal.verdict}: ${proposal.reason}\nproposal: ${folder}`;
}

/** The candidate `from` which the attempt `id` in `folder` starts, a person's or one a model writes now, and what came of trying it for `attempting`. */
async function finishedOf(attempting: Attempting, { id, folder, from }: Started): Promise<Finished> {
  if ("made" in from) return patchedFinish(attempting, folder, from.made);
  const written = await writtenPatch({ id, folder, attempting, candidates: candidatesOf(attempting.dependencies), opened: from.opened });
  if (written.made === null) return written;
  keepDiff(folder, written.made.diff);
  return { made: written.made, hypothesis: written.hypothesis, outcome: await writtenOutcome(attempting, folder, written) };
}

/** What came of trying `made`, a person's candidate, for `attempting` in `folder`. */
async function patchedFinish(attempting: Attempting, folder: string, made: MadeCandidate): Promise<Finished> {
  keepDiff(folder, made.diff);
  const { hypothesis } = attempting.ask;
  return { made, hypothesis, outcome: await outcomeOf(attempting, { folder, made, hypothesis }) };
}

/** The outcome of trying a model's patch, `drafted`, for `attempting` in `folder`: on what the question left to spend, and with its cost, whether a trial ran or not, since the question was paid for. */
async function writtenOutcome(attempting: Attempting, folder: string, drafted: Drafted): Promise<Outcome> {
  const { made, hypothesis, spentUsd, assumedUsd } = drafted;
  const outcome = await outcomeOf(attempting, { folder, made, hypothesis, assumedUsd });
  const costUsd = spentUsd === null || outcome.costUsd === null ? null : spentUsd + outcome.costUsd;
  return { ...outcome, costUsd, ran: true };
}

/**
 * What `proposal.json` says of an attempt: what was asked (`ask`) of the problem `chosen`, through `dependencies`, on its `cases` with the `evidence` left out, the candidate `made` of the
 * attempt `id` on `base` with its `hypothesis`, and what the outcome says: `verdict`, `reason` and `costUsd`.
 */
function proposalOf({ ask, dependencies, chosen, cases, evidence }: Attempting, { id, base }: Started, { made, hypothesis, outcome: { verdict, reason, costUsd } }: Finished): Proposal {
  const { fingerprint, label, tickets } = chosen.problem;
  return {
    v: 1, id, at: dependencies.now(), problem: { fingerprint, label, tickets: tickets.length }, hypothesis,
    base, candidate: made?.candidate ?? null, path: CHANGEABLE[0], writer: ask.patch === null ? "model" : "person", mode: modeOf(ask), verdict, reason, costUsd, cases, evidence,
  };
}

/** Writes the end line under `stateDirectory` from a proposal's `id`, `at`, `verdict`, `reason` and `costUsd`; `isRun` is whether anything was spent, and `inputs` is kept when nothing was. */
function endAttempt(stateDirectory: string, { id, at, verdict, reason, costUsd }: Proposal, { isRun, inputs }: Trials): void {
  appendLedger(stateDirectory, { v: 1, kind: "end", id, at, verdict, reason, costUsd, ...(!isRun && { ran: false, ...(inputs !== undefined && { inputs }) }) });
}

/** What the candidate of `trying` came to in the attempt `attempting`: stopped before any trial, or judged by the evaluation. */
async function outcomeOf(attempting: Attempting, trying: Trying): Promise<Outcome> {
  const { plan: { minimumCases }, cases: { length } } = attempting;
  return length < minimumCases ? notRun(tooFewCases(attempting)) : judgedByTrials(attempting, trying);
}

async function judgedByTrials(attempting: Attempting, trying: Trying): Promise<Outcome> {
  const stopped = await stoppedByBriefs(attempting, trying);
  if (stopped !== null) return stopped;
  const { assumedUsd } = trying;
  if (assumedUsd === undefined) return evaluationOrFailure(attempting, trying, attempting.maxUsd);
  const ceiling = ceilingNow(attempting);
  if (ceiling === null) return notRun(SWITCHED_OFF);
  return ceiling <= assumedUsd ? notRun("the model's question used all the attempt may spend") : evaluationOrFailure(attempting, trying, ceiling - assumedUsd);
}

async function evaluationOrFailure(attempting: Attempting, trying: Trying, maxUsd: number | null): Promise<Outcome> {
  try {
    return await evaluated(attempting, trying, maxUsd);
  } catch (error) {
    return { verdict: "inconclusive", reason: `the evaluation failed: ${messageOf(error)}`, costUsd: null, ran: true };
  }
}

/** Why no trial is run on the candidate `made` in `folder`, asked with `dependencies`: its two briefs are the same, or could not be written; null when they differ. */
async function stoppedByBriefs({ dependencies }: Attempting, { folder, made }: Trying): Promise<Outcome | null> {
  try {
    const isAnother = await candidatesOf(dependencies).writesAnotherBrief({ made, work: join(folder, WORK_DIR), modules: join(dependencies.toolRoot, "node_modules") });
    return isAnother ? null : notRun("not exercised: both versions write the same brief");
  } catch (error) {
    return notRun(`the briefs could not be written: ${messageOf(error)}`);
  }
}

/** Has the evaluator of `attempting` run its `cases` on the candidate `made` under `hypothesis`, spending at most `maxUsd`, keeping the results in `folder`. */
async function evaluated(attempting: Attempting, { folder, made, hypothesis }: Trying, maxUsd: number | null): Promise<Outcome> {
  const { dependencies, cases } = attempting;
  const { results, isCancelled } = await dependencies.evaluator.run({
    repo: made.clone, base: made.base, candidate: made.candidate, cases, hypothesis, plan: join(folder, "plan.json"), folder, maxUsd,
  });
  const ending: Ending = isCancelled ? { verdict: "inconclusive", reason: "interrupted" } : endingOf(compareResults(results, attempting.plan), parsePlan(readFileSync(DEFAULT_PLAN_FILE, "utf8")));
  return { ...ending, results, costUsd: costOf(results), ran: true };
}

const notRun = (reason: string): Outcome => ({ verdict: "inconclusive", reason, costUsd: 0, ran: false });
