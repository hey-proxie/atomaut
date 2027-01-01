/**
 * What a finding's evidence proves. The stage checks it itself: a reviewer's word blocks no candidate.
 */
import type { CandidateName, Finding } from "./competition.types.ts";
import type { Claim, ContractEvidence, Evidence, Facts, Proof, Report, Supporters } from "./review.types.ts";

/** A quote shorter than this is in almost any text, so it names no contract. */
const LEAST_QUOTE = 10;
/** A reviewer's program reads every at sign as this one (`claude-judge.ts`), and may quote it so. */
const FULL_WIDTH_AT = "\u{FF20}";
const LINE_MARK = /^[+\- ]/gm;

/**
 * The finding a claim is, with what its evidence showed. A command proves it when it fails on the candidate and passes on the starting tree or the other
 * candidate, a check when it is recorded as failed on the candidate. A contract is never proven by one reviewer: see `contractedBy`.
 * @param claim what the reviewer claimed
 * @param claim.candidate the candidate it is about
 * @param claim.summary what it says is wrong
 * @param claim.evidence what it offers as evidence
 * @param facts what the stage knows about the candidates
 */
export async function findingOf({ candidate, summary, evidence }: Claim, facts: Facts): Promise<Finding> {
  const base = { candidate, summary, isProven: false };
  if (evidence === null) return { ...base, evidence: "none", shown: "no evidence was given" };
  return { ...base, evidence: evidence.kind, ...(await shownBy(candidate, evidence, facts)) };
}

/** What the `evidence` of a finding of `candidate` showed, checked against `facts`. */
async function shownBy(candidate: CandidateName, evidence: Evidence, facts: Facts): Promise<Proof> {
  if (evidence.kind === "command") return byCommand(candidate, evidence.command, facts);
  if (evidence.kind === "check") return byCheck(candidate, evidence.check, facts);
  return byContract(candidate, evidence, facts);
}

async function byCommand(candidate: CandidateName, command: string, { runs }: Facts): Promise<Proof> {
  const said = (shown: string, { isProven = false } = {}) => ({ shown: `\`${command}\` ${shown}`, isProven });
  if ((await runs(candidate, command)) !== "failed") return said("did not fail on that change");
  if ((await runs(null, command)) === "passed") return said("failed on that change and passed on the starting tree", { isProven: true });
  const other = candidate === "a" ? "b" : "a";
  if ((await runs(other, command)) === "passed") return said("failed on that change and passed on the other", { isProven: true });
  return said("failed on that change, and passed neither on the starting tree nor on the other");
}

function byCheck(candidate: CandidateName, check: string, { checksOf }: Facts): Proof {
  const isFailed = Object.entries(checksOf(candidate)).some(([name, isPassed]) => name === check && !isPassed);
  return { shown: isFailed ? `the recorded check ${check} failed on that change` : `no recorded check ${check} failed on that change`, isProven: isFailed };
}

/**
 * A contract whose two quotes are both there is kept by the words it quotes of the task, so that reports of it can be counted.
 * @param candidate the candidate said to break it
 * @param evidence the two quotes
 * @param evidence.ticketQuote the words of the task
 * @param evidence.diffQuote the words of the change
 * @param facts what the stage knows
 * @param facts.task the task, as the reviewer read it
 * @param facts.diffOf what reads the candidate's diff
 */
function byContract(candidate: CandidateName, { ticketQuote, diffQuote }: ContractEvidence, { task, diffOf }: Facts): Proof {
  const diff = diffOf(candidate);
  const isInTask = isQuoted(ticketQuote, task);
  const isInDiff = isQuoted(diffQuote, diff) || isQuoted(diffQuote, diff.replaceAll(LINE_MARK, ""));
  if (!isInTask || !isInDiff) return { shown: `a quote is not in the ${isInTask ? "change" : "task"} word for word`, isProven: false };
  return { shown: "both quotes are there word for word", isProven: false, quote: plain(ticketQuote) };
}

/** Whether `quote` is long enough to name something and stands in `text`, whatever the lines are broken into. PURE. */
export function isQuoted(quote: string, text: string): boolean {
  const words = plain(quote);
  return words.length >= LEAST_QUOTE && plain(text).includes(words);
}

const plain = (text: string): string => text.replaceAll(FULL_WIDTH_AT, "@").replaceAll(/\s+/g, " ").trim();

/**
 * The candidates a contract finding blocks: more than half of the reviewers asked in a round report or confirm, in any round, that the candidate breaks
 * the same words of the task. PURE.
 * @param reports every report so far
 * @param reviewers how many review each round
 */
export function contractedBy(reports: readonly Report[], reviewers: number): CandidateName[] {
  const supporters = new Map<string, Supporters>();
  for (const report of reports) addSupport(supporters, report);
  return supporters.values().filter(({ by }) => by.size * 2 > reviewers).map(({ candidate }) => candidate).toArray();
}

/** Counts the `reviewer` of a report among the `supporters` of each contract its `findings` name. */
function addSupport(supporters: Map<string, Supporters>, { reviewer, findings }: Report): void {
  const contracts = findings.filter(({ quote }) => quote !== undefined);
  for (const finding of contracts) support(supporters, finding, reviewer);
}

function support(supporters: Map<string, Supporters>, { candidate, quote }: Finding, reviewer: number): void {
  const key = `${candidate} ${quote}`;
  const by = supporters.get(key)?.by ?? new Set<number>();
  supporters.set(key, { candidate, by: by.add(reviewer) });
}
