/** Test support for `improve propose`: a board whose logs show a failure repeating, captured cases, and an evaluator that stands in. */
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { casesDirectory } from "../../ticket-eval/capture/capture.ts";
import { parsePlan, planHash } from "../../ticket-eval/plan.ts";
import type { ArmName, Outcome, Results, Trial } from "../../ticket-eval/results.types.ts";
import { appendSendBack } from "../paperwork/send-backs.ts";
import type { EvaluationAsk, Evaluator } from "./evaluator.types.ts";
import { improvementsDirectory } from "./folders.ts";
import type { Release } from "./folders.types.ts";
import type { CaseSplit, Shown, StandIn } from "./propose.test.support.types.ts";
import type { ProposalAsk } from "./propose.types.ts";

export const NOW = Date.parse("2027-01-01T00:00:00Z");
const AT = NOW - 86_400_000;

/** The tickets whose reviews sent them back for the same reason. */
export const EVIDENCE = ["T-1", "T-2", "T-3"];

const pullOf = (ticket: string): string => `https://github.com/o/app/pull/${ticket.slice(2)}`;

const outcomeLine = (ticket: string): string => `${JSON.stringify({
  v: 1, run: `${ticket}@${AT}`, ticket, at: AT, model: "m", effort: "high", repos: ["app"], labels: [], prs: [pullOf(ticket)],
  rounds: [], final: "ready-pr", needsYou: 0, wallMs: 0, tokens: {},
})}\n`;

/** A board whose outcome log and send-backs show `acceptance` repeating in {@link EVIDENCE}, with `holdout` cases free of them besides one of `T-1` and one for development. */
export function repeatedFailure(holdout = 20) {
  const root = temporaryDirectory("improve-propose-");
  const stateDirectory = join(root, "state");
  const hostPath = join(root, "host.json");
  writeFileSync(hostPath, "{}");
  writeLogs(stateDirectory);
  for (let at = 1; at <= holdout; at += 1) writeCase(stateDirectory, `H-${at}`, "holdout");
  writeCase(stateDirectory, "T-1", "holdout");
  writeCase(stateDirectory, "D-1", "development");
  return { root, board: { stateDir: stateDirectory, hostPath } };
}

function writeLogs(stateDirectory: string): void {
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  writeFileSync(join(stateDirectory, "tickets", "outcomes.jsonl"), EVIDENCE.map((ticket) => outcomeLine(ticket)).join(""));
  for (const ticket of EVIDENCE) appendSendBack(stateDirectory, { at: AT, url: pullOf(ticket), head: "h", kind: "code", reason: "acceptance" });
}

export function writeCase(stateDirectory: string, key: string, split: CaseSplit): void {
  const folder = join(casesDirectory(stateDirectory), key);
  for (const directory of ["builder", "held-out"]) mkdirSync(join(folder, directory), { recursive: true });
  writeFileSync(join(folder, "case.json"), JSON.stringify({ version: 1, ticket: key, split }));
  writeFileSync(join(folder, "builder", "builder.json"), JSON.stringify({ ticket: { key, title: "t" }, environment: {}, budgets: { trialMinutes: 1 }, attachments: [] }));
  writeFileSync(join(folder, "builder", "ticket.md"), `# ${key}\n`);
  writeFileSync(join(folder, "held-out", "tests.diff"), "");
}

export const askFor = (changes: Partial<ProposalAsk> = {}): ProposalAsk => ({
  fingerprint: "send-back:acceptance", patch: "example.patch", hypothesis: "Checking each criterion lowers acceptance misses.", days: 28, plan: null, repo: null, maxUsd: 100, ...changes,
});

/** An evaluator that answers results where the arms pass as `shown` says, refuses every evaluation with `refusal` when one is given, and keeps what it was asked. */
export function standIn(shown: Shown = {}, refusal: string | null = null): StandIn {
  const asked: EvaluationAsk[] = [];
  const evaluator: Evaluator = {
    refusal: () => refusal,
    run: async (ask) => {
      asked.push(ask);
      return { results: resultsOf(ask, shown), isCancelled: shown.isCancelled ?? false };
    },
  };
  return { evaluator, asked };
}

const outcomeOf = (passing: readonly ArmName[], arm: ArmName): Outcome => (passing.includes(arm) ? "passed" : "failed");

function resultsOf({ base, candidate, cases, plan, maxUsd }: EvaluationAsk, { passing = ["candidate"], candidateCost = 1 }: Shown): Results {
  const { trialsPerCase } = parsePlan(readFileSync(plan, "utf8"));
  const arms: readonly ArmName[] = ["baseline", "candidate"];
  const trials = cases.flatMap((name) => arms.flatMap((arm) => Array.from({ length: trialsPerCase }, (_, at): Trial => ({
    case: name, arm, trial: at + 1, outcome: outcomeOf(passing, arm), reason: null, taskCommit: "t", checks: {}, interventions: 0, wallMs: 1, tokens: 1,
    costUsd: arm === "candidate" ? candidateCost : 1,
  }))));
  return {
    version: 1, mode: maxUsd === null ? "simulated" : "live", planSha: planHash(parsePlan(readFileSync(plan, "utf8"))),
    baseline: { ref: base, sha: base }, candidate: { ref: candidate, sha: candidate }, model: "m", effort: "high", cases, trials,
  };
}

/** Holds the attempt lock under `stateDirectory` as another living process would, and answers what releases it. The runner refuses a signal to its own pid, so the holder named is its parent. */
export function heldElsewhere(stateDirectory: string): Release {
  const path = join(improvementsDirectory(stateDirectory), "attempt.lock");
  mkdirSync(improvementsDirectory(stateDirectory), { recursive: true });
  writeFileSync(path, `${process.ppid}\n`);
  return () => unlinkSync(path);
}
