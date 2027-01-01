/**
 * One reviewer in one round: it is asked for findings on both candidates, whose evidence is then checked, and for the one it prefers, through the blind
 * judge. It is shown no name, folder or model, and nothing of what another reviewer said in the same round.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { blinded } from "../../../ticket-eval/judge/blind.ts";
import { judgeBuilds, MAX_DIFF_CHARACTERS } from "../../../ticket-eval/judge/judge.ts";
import type { Build, Judged, Question } from "../../../ticket-eval/judge/judge.types.ts";
import type { CandidateName, Finding, ReviewAsk, Reviewed, Used } from "../competition.types.ts";
import { findingOf } from "./evidence.ts";
import { claimedIn, findingsPrompt } from "./findings.ts";
import type { Asking, Claimed, Facts, ReviewHost, Said, Tally } from "./review.types.ts";

/** One findings question, and the preference asked in both orders. */
const PROGRAMS = 3;
/** The parts of a dollar a program's share is cut to, so that the three never pass the reviewer's. */
const USD_PARTS = 10_000;
const NOT_ASKED: Reviewed = { picked: null, blocks: [] };

/**
 * Asks one reviewer about the candidates of `ask`. One that cannot be asked, or a change too long to be read whole, picks nothing and proves nothing.
 * @param host what asks it and checks its evidence
 * @param ask the round, the reviewer, the candidates, its share and the earlier findings
 */
export async function reviewBy(host: ReviewHost, ask: ReviewAsk): Promise<Used<Reviewed>> {
  const tally: Tally = { usd: 0, tokens: 0 };
  const shown = blind(host);
  if (ask.candidates.some((candidate) => shown.diffOf(candidate).length > MAX_DIFF_CHARACTERS)) return { answer: NOT_ASKED, ...tally };
  const answer = await answered(shown, ask, async (prompt) => counted(tally, await host.ask(prompt, shareOfOne(ask.shareUsd))));
  return { answer, ...tally };
}

/** The `findings` of earlier rounds as a reviewer reads them, without the words of `hide`: another reviewer's words can name a model too. */
const blindedFindings = (findings: readonly Finding[], hide: readonly string[]): Finding[] => findings.map((finding) => ({ ...finding, summary: blinded(finding.summary, hide), shown: blinded(finding.shown, hide) }));

/** The `host` with its task and diffs as a reviewer reads them, which is also what its quotes are looked for in. */
function blind(host: ReviewHost): ReviewHost {
  const { task, diffOf, hide } = host;
  return { ...host, task: blinded(task, hide), diffOf: (candidate) => blinded(diffOf(candidate), hide) };
}

const shareOfOne = (shareUsd: number): number => Math.floor((shareUsd / PROGRAMS) * USD_PARTS) / USD_PARTS;

/** Adds what one program used, `usd` and `tokens`, to `tally`, which is unknown once any figure is, and answers what it `said`. */
function counted(tally: Tally, { said, usd, tokens }: Said): string | null {
  Object.assign(tally, { usd: sumOf(tally.usd, usd), tokens: sumOf(tally.tokens, tokens) });
  return said;
}

const sumOf = (held: number | null, more: number | null): number | null => (held === null || more === null ? null : held + more);

/** The findings and then the preference of the reviewer of `ask`, each asked with `said` and checked against `host`. */
async function answered(host: ReviewHost, ask: ReviewAsk, said: Asking): Promise<Reviewed> {
  const order = host.random() < 0.5 ? [...ask.candidates] : ask.candidates.toReversed();
  const { task, diffOf } = host;
  const answer = await said(findingsPrompt({ task, diffs: order.map(diffOf), order, earlier: blindedFindings(ask.earlier, host.hide) }));
  if (answer === null) return NOT_ASKED;
  const findings = await findingsOf(claimedIn(answer, order), ask.earlier, host);
  keep(host.folder, `review-${ask.round}-${ask.reviewer}-findings.json`, { order, said: answer, findings });
  const blocks = ask.candidates.filter((candidate) => findings.some((finding) => finding.isProven && finding.candidate === candidate));
  return { picked: pickedIn(await preferred(host, ask, said)), blocks, findings };
}

/**
 * Each claim with its evidence checked, one after the other so that one reviewer runs one command at a time, and each confirmed contract.
 * @param claimed what the reviewer answered
 * @param claimed.claims its findings
 * @param claimed.confirms the numbers of the earlier findings it agrees with
 * @param earlier those findings, in the order they were numbered
 * @param facts what evidence is checked against
 */
async function findingsOf({ claims, confirms }: Claimed, earlier: readonly Finding[], facts: Facts): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const claim of claims) findings.push(await findingOf(claim, facts));
  const agreed = earlier.flatMap((finding, at) => (finding.quote !== undefined && confirms.includes(`F${at + 1}`) ? [finding] : []));
  return [...findings, ...agreed];
}

/**
 * The blind judge's preference, whose mapping of 1 and 2 is kept beside the findings. The judge blinds the task and the diffs itself, which changes
 * nothing of what is blinded already. No build started from a folder a reviewer could read, so the base it is given is a name nothing holds.
 * @param host what the reviewer is shown
 * @param ask the round asked
 * @param ask.round its number
 * @param ask.reviewer the reviewer's number
 * @param ask.candidates the two candidates
 * @param said what asks each of the two questions
 */
function preferred(host: ReviewHost, { round, reviewer, candidates }: ReviewAsk, said: Asking): Promise<Judged> {
  const builds = candidates.map((label): Build => ({ label, tree: join(host.folder, `build-${label}.patch`), passed: true })) as [Build, Build];
  const record = join(host.folder, `review-${round}-${reviewer}.json`);
  const candidateAt = new Map(candidates.map((label, at) => [builds[at].tree, label]));
  const diffOf = (_base: string, tree: string) => host.diffOf(candidateAt.get(tree) as CandidateName);
  const base = join(host.folder, randomBytes(8).toString("hex"));
  return judgeBuilds({ base, builds, criteria: host.task, hide: host.hide, record }, { ask: judgeAsk(said), diffOf, random: host.random });
}

/** The judge's way of asking, by `said`. It THROWS on no answer, which leaves the preference inconclusive. */
const judgeAsk = (said: Asking) => async ({ prompt }: Question): Promise<string> => {
  const answer = await said(prompt);
  if (answer === null) throw new Error("the reviewer gave no answer");
  return answer;
};

function pickedIn({ verdict, winner }: Judged): Reviewed["picked"] {
  if (verdict === "inconclusive") return null;
  return verdict === "tie" ? "tie" : (winner as CandidateName);
}

function keep(folder: string, name: string, value: unknown): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}
