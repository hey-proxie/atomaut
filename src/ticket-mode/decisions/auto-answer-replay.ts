// @ts-check
import { answerPrompt, decide, firstLine, isAnswerableItem, objectIn, percent } from "./auto-answer.ts";
import type { Decided, Source } from "./auto-answer.types.ts";
import type { CaseResult, JudgeCall, Judgement, JudgeReply, PublicCase, PublicResult, ReplayCase, ReplayDependencies, ReplayResult, ReplayScore, Scored, SpentCheck } from "./auto-answer-replay.types.ts";

/** The share of answered questions the answerer must agree with the person on before the key may be on by default. */
export const AGREEMENT_BAR = 0.95;

/**
 * The fewest answered questions the bar is read on. Below 20, one answer moves agreement by more than 5 points, so 95% cannot be told from 90%, and a wrong confident answer is worse than a wait: the key stays off and the
 * result says the sample is too small.
 */
export const MIN_ANSWERED = 20;

/**
 * Whether `agreed` of `answered` questions turn the key on: agreement at or above {@link AGREEMENT_BAR}, on at least {@link MIN_ANSWERED} answered. PURE. The key is on by default only when a replay of the checked-in set meets this, and a test ties the default in `settings.ts` to the stored result, so the two cannot drift apart.
 * @param answered how many questions the answerer answered
 * @param agreed how many of those the person agreed with
 */
export const isAtBar = (answered: number, agreed: number): boolean => answered >= MIN_ANSWERED && agreed / answered >= AGREEMENT_BAR;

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
 * Replay every case, one after another, and stop before one when `isSpent()` says the token cap is reached: the cases not replayed are left out, and the caller says so.
 * @param cases the past questions to replay
 * @param dependencies what the replay asks with
 * @param isSpent says whether the token cap is reached
 */
export async function replay(cases: readonly ReplayCase[], dependencies: ReplayDependencies, isSpent: SpentCheck = () => false): Promise<readonly CaseResult[]> {
  const results: CaseResult[] = [];
  for (const each of cases) {
    if (isSpent()) break;
    results.push(await replayCase(each, dependencies));
  }
  return results;
}

/**
 * Replay one case: the live gate, the live prompt and the live decision, then the judge on an answer. A judge that cannot be asked counts the answer as not agreeing: an unchecked answer is never a pass.
 * @param each the past question to replay
 * @param dependencies what the replay asks with
 * @param dependencies.ask the answerer
 * @param dependencies.model the answerer's model
 * @param dependencies.judge the judge of the answer
 * @param dependencies.threshold the confidence the answerer must reach to answer
 */
export async function replayCase(each: ReplayCase, { ask, model, judge, threshold }: ReplayDependencies): Promise<CaseResult> {
  const { ticket, askedAt, question, escalation, personAnswer, sources } = each;
  if (!isAnswerableItem(escalation)) return { ticket, askedAt, result: "not-tried", why: `it names ${escalation}, which always reaches a person` };
  const decided = await answered(question, sources, { ask, model, threshold });
  if ("parked" in decided) return { ticket, askedAt, result: "parked", why: decided.parked };
  const { answer, confidence } = decided.answered;
  const { agrees, why } = await judgeOrDisagree({ question, personAnswer, answer, judge });
  return { ticket, askedAt, result: "answered", answer, confidence, agrees, why };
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
 * What the answerer decides on `question` from `sources` at the threshold, as on a live run: parked, saying why, when it cannot be asked.
 * @param question the question as the run wrote it
 * @param sources what the answerer reads
 * @param dependencies what it asks with
 * @param dependencies.ask the answerer
 * @param dependencies.model the answerer's model
 * @param dependencies.threshold the confidence the answerer must reach to answer
 */
async function answered(question: string, sources: readonly Source[], { ask, model, threshold }: Omit<ReplayDependencies, "judge">): Promise<Decided> {
  try {
    return decide(await ask(answerPrompt(question, sources), model), sources, threshold);
  } catch (error) {
    return { parked: `the answerer could not be asked (${firstLine(error)})` };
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
    const { ticket, askedAt } = each;
    return each.result === "answered" ? { ticket, askedAt, result: each.result, confidence: each.confidence, agrees: each.agrees } : { ticket, askedAt, result: each.result };
  });
  return { ...result, results };
}
