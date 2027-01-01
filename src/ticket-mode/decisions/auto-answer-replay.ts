// @ts-check
import { answerQuestion } from "../auto-answers/answer-question.ts";
import { barredQuestion } from "../auto-answers/never.ts";
import { isAccepting, isTicketDecision, planDecisionIn, reviewQuestion } from "../auto-answers/review-gate.ts";
import { REVIEWER_VERDICT_LABEL, reviewPrompt } from "../auto-answers/review-prompt.ts";
import { readVerdictForAnswer } from "../auto-answers/verdict.ts";
import { firstLine } from "./auto-answer/first-line.ts";
import { answerPrompt } from "./auto-answer/prompt.ts";
import { objectIn, percent } from "./auto-answer/reply.ts";
import type { CaseResult, GateResult, JudgeCall, Judgement, JudgeReply, Kind, KindScored, KindScores, Outcome, Passed, PublicCase, PublicResult, ReplayCase, ReplayDependencies, ReplayLimits, ReplayResult, ReplayScore, ReviewCase, RunCase, Scored } from "./auto-answer-replay.types.ts";

const ITEM_NOT_STORED = "the escalation item it named was not stored, so it cannot be told from one a person answers";

/** The share of answered questions the answerer must agree with the person on before the key may be on by default. */
export const AGREEMENT_BAR = 0.95;

/**
 * The fewest answered questions the bar is read on. Below 20, one answer moves agreement by more than 5 points, so 95% cannot be told from 90%, and a wrong confident answer is worse than a wait: the key stays off and the
 * result says the sample is too small.
 */
export const MIN_ANSWERED = 20;

/**
 * Whether `agreed` of `answered` questions turn the key on: agreement at or above {@link AGREEMENT_BAR}, on at least {@link MIN_ANSWERED} answered. PURE. The key is on by default only when a replay of the checked-in set meets this for that kind, and a test ties each default in `setting-defaults.ts` to the stored result, so the two cannot drift apart.
 * @param answered how many questions the answerer answered
 * @param agreed how many of those the person agreed with
 */
export const isAtBar = (answered: number, agreed: number): boolean => answered >= MIN_ANSWERED && agreed / answered >= AGREEMENT_BAR;

/**
 * Each kind's score and its line, apart: one kind's agreement never turns the other on. PURE.
 * @param results what each replayed case came to
 */
export function kindScoresOf(results: readonly KindScored[]): KindScores {
  const of = (kind: Kind) => {
    const score = scoreOf(results.filter((each) => each.kind === kind));
    return { score, verdict: verdictOf(score) };
  };
  return { run: of("run"), review: of("review") };
}

/**
 * The score of a replay's results. PURE.
 * @param results what each replayed case came to
 */
export function scoreOf(results: readonly Scored[]): ReplayScore {
  const answered = results.filter((each) => each.result === "answered");
  const agreed = answered.filter((each) => each.agrees === true).length;
  return {
    cases: results.length,
    tried: results.filter((each) => each.result !== "not-tried").length,
    answered: answered.length,
    agreed,
    agreement: answered.length === 0 ? null : agreed / answered.length,
    meetsBar: isAtBar(answered.length, agreed),
  };
}

/**
 * A share as a percentage to one decimal, `94.7%`, without a trailing `.0`: whole percentages round 94.7% up to the bar it misses. PURE.
 * @param share the share, from 0 to 1
 */
const exact = (share: number): string => `${Number((share * 100).toFixed(1))}%`;

/**
 * A gap between two shares in percentage points, to one decimal. PURE.
 * @param share the gap between two shares, so 0.05 is five points
 */
const points = (share: number): string => {
  const gap = Number((share * 100).toFixed(1));
  return `${gap} ${gap === 1 ? "point" : "points"}`;
};

/**
 * The score in one line, for the pull request and the docs: the agreement and the sample, and by how much it misses the bar when it does. PURE.
 * @param score the replay's score
 * @param score.cases how many past questions there were
 * @param score.tried how many the answerer tried
 * @param score.answered how many it answered
 * @param score.agreed how many of those the person agreed with
 * @param score.agreement the share agreed, or null when none was answered
 * @param score.meetsBar whether the score meets the bar
 */
export function verdictOf({ cases, tried, answered, agreed, agreement, meetsBar: met }: ReplayScore): string {
  if (agreement === null) return `No agreement to read: the answerer answered none of ${tried} tried, from ${cases} past questions. The key stays off: the bar needs ${MIN_ANSWERED} answered at ${percent(AGREEMENT_BAR)}.`;
  const sample = `${answered} answered of ${tried} tried, from ${cases} past questions`;
  const read = `Agreement ${exact(agreement)} (${agreed} of ${answered}), ${sample}.`;
  if (met) return `${read} It meets the ${percent(AGREEMENT_BAR)} bar on at least ${MIN_ANSWERED} answered, so the key is on by default.`;
  const misses = [
    ...(agreement < AGREEMENT_BAR ? [`${points(AGREEMENT_BAR - agreement)} under the ${percent(AGREEMENT_BAR)} bar`] : []),
    ...(answered < MIN_ANSWERED ? [`${MIN_ANSWERED - answered} answered short of the ${MIN_ANSWERED} the bar is read on`] : []),
  ];
  return `${read} The key stays off: ${misses.join(", ")}.`;
}

/**
 * Replay every case, `jobs` at a time, and start none once `isSpent()` says the token cap is reached: the cases not replayed are left out, and the caller says so. The results keep the cases' order.
 * @param cases the past questions to replay
 * @param dependencies what the replay asks with
 * @param limits what holds the replay back
 * @param limits.isSpent says whether the token cap is reached
 * @param limits.jobs how many cases are replayed at once
 */
export async function replay(cases: readonly ReplayCase[], dependencies: ReplayDependencies, { isSpent = () => false, jobs = 1 }: ReplayLimits = {}): Promise<readonly CaseResult[]> {
  const results: CaseResult[] = [];
  const waiting = cases.entries();
  const work = async (): Promise<void> => {
    for (let next = waiting.next(); !next.done && !isSpent(); next = waiting.next()) {
      const [at, each] = next.value;
      results[at] = await replayCase(each, dependencies);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, jobs) }, work));
  return results.filter((each) => each !== undefined);
}

/**
 * Replay one case: the live gates that read the question, the live prompt of its kind and the live decision, then the judge on what would have been recorded: a run's answer, or a reviewer's Reading 2 once the model accepts it. A judge that cannot be asked counts the answer as not agreeing: an unchecked answer is never a pass.
 * @param each the past question to replay
 * @param dependencies what the replay asks with
 * @param dependencies.ask the answerer
 * @param dependencies.model the answerer's model
 * @param dependencies.judge the judge of the answer
 * @param dependencies.threshold the confidence the answerer must reach to answer
 */
export async function replayCase(each: ReplayCase, dependencies: ReplayDependencies): Promise<CaseResult> {
  const { ticket, askedAt, kind } = each;
  const of = { ticket, askedAt, kind };
  const gate = kind === "review" ? reviewGate(each) : runGate(each);
  if ("barred" in gate) return { ...of, result: "not-tried", why: gate.barred };
  return { ...of, ...(await askAndJudge(gate, each.personAnswer, dependencies)) };
}

/**
 * The gates of a run's own question, as a live run has them before the model is asked. A past question whose item was not stored is not put to the model either: it cannot be told from one on the escalation list, which always reaches a person. PURE.
 * @param each the past question
 * @param each.question the question as the run wrote it
 * @param each.escalation the item it named
 * @param each.description the ticket as it stood
 * @param each.sources what the answerer reads
 * @param each.ticket the ticket's key
 */
function runGate({ question, escalation, description, sources, ticket }: RunCase): GateResult {
  const asked = { question, escalation, sources, prompt: answerPrompt, evidence: null, ticket: description ?? sources.find(({ label }) => label === `the ticket ${ticket}`)?.text ?? "" };
  const barred = barredQuestion(asked) ?? (escalation === undefined ? ITEM_NOT_STORED : null);
  return barred === null ? { asked } : { barred };
}

/**
 * The gates of a reviewer's ask, as a live run has them: a recommendation of Reading 2 with no condition, about a line of the plan's decisions and of no line of the ticket's, and past the never list. The gates on the run's state (finished, no stand-off) are not replayed: the past does not hold them. PURE.
 * @param each the past ask
 * @param each.verdict the reviewer's verdict as posted
 * @param each.planDecisions the plan's decisions
 * @param each.description the ticket as it stood
 * @param each.sources what the answerer reads
 */
function reviewGate({ verdict, planDecisions, description, sources }: ReviewCase): GateResult {
  const read = readVerdictForAnswer(verdict);
  if ("parked" in read) return { barred: read.parked };
  const decision = planDecisions === null ? null : planDecisionIn(planDecisions, read);
  if (decision === null) return { barred: "it quotes no line of the plan's decisions" };
  if (isTicketDecision(description, decision)) return { barred: "it quotes a line of the ticket's own Decisions" };
  const asked = { question: reviewQuestion(decision, read.reading2), ticket: description, sources, prompt: reviewPrompt, evidence: REVIEWER_VERDICT_LABEL };
  const barred = barredQuestion(asked);
  return barred === null ? { asked, recorded: read.reading2 } : { barred };
}

async function askAndJudge({ asked, recorded }: Passed, personAnswer: string, { ask, model, judge, threshold }: ReplayDependencies): Promise<Outcome> {
  const decided = await answerQuestion({ ...asked, ask, model, threshold });
  if ("parked" in decided) return { result: "parked", why: decided.parked };
  const { answer, confidence } = decided.answered;
  if (recorded !== undefined && !isAccepting(answer)) return { result: "parked", why: "the answerer did not accept the departure" };
  const { agrees, why } = await judgeOrDisagree({ question: asked.question, personAnswer, answer: recorded ?? answer, judge });
  return { result: "answered", answer: recorded ?? answer, confidence, agrees, why };
}

async function judgeOrDisagree({ question, personAnswer, answer, judge }: JudgeCall): Promise<Judgement> {
  try {
    const { agrees, why } = await judge(question, personAnswer, answer);
    return { agrees, why };
  } catch (error) {
    return { agrees: false, why: `the judge could not be asked, so it counts as not agreeing (${firstLine(error)})` };
  }
}

/**
 * The judge's prompt: the question, both answers, and the one JSON object it answers with. PURE.
 * @param question the question as the run wrote it
 * @param personAnswer the answer the person gave
 * @param autoAnswer the answer the answerer gave
 */
export function judgePrompt(question: string, personAnswer: string, autoAnswer: string): string {
  return [
    "An unattended software worker asked a person the question below. The person answered it. Separately, an automatic answerer answered it too.",
    "Does the automatic answer agree with the person's? It agrees only when a worker told the automatic answer would do the same thing the person's answer tells it to do. Wording does not matter; a different choice, a missing condition the person set, or a hedge where the person was definite, does not agree.",
    "Reply with ONE JSON object and nothing else: {\"agrees\": true or false, \"why\": \"<one sentence>\"}.",
    "",
    `<question>\n${question.trim()}\n</question>`,
    `<person_answer>\n${personAnswer.trim()}\n</person_answer>`,
    `<automatic_answer>\n${autoAnswer.trim()}\n</automatic_answer>`,
  ].join("\n");
}

/**
 * The judge's reply read, or null when it is not the object its prompt asks for. PURE.
 * @param text the judge's reply
 */
export function judgementOf(text: string): Judgement | null {
  const read = objectIn(text) as JudgeReply | null;
  if (read === null || typeof read !== "object") return null;
  const { agrees, why } = read;
  return typeof agrees === "boolean" && typeof why === "string" ? { agrees, why } : null;
}

/**
 * `result` with every question, answer and reason taken out ({@link PublicCase}). PURE. The full result stays on the host, under `<stateDir>/evals/auto-answer/`, because atomaut is public and the questions, answers and ticket text are the organisation's own.
 * @param result the full replay result
 */
export function publicResultOf(result: ReplayResult): PublicResult {
  const results = result.results.map((each): PublicCase => {
    const { ticket, askedAt, kind } = each;
    return each.result === "answered" ? { ticket, askedAt, kind, result: each.result, confidence: each.confidence, agrees: each.agrees } : { ticket, askedAt, kind, result: each.result };
  });
  return { ...result, results };
}
