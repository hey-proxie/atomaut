/**
 * The one question a model is asked to write a patch (HEY-642). It is given no tool and no case: only the problem's name and count, the lesson's text and the brief's source. It answers with
 * words, and the tool makes the patch from them, which passes the same check as a person's.
 */
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { askHeadless } from "../readiness/headless-claude.ts";
import { objectIn, replyOf } from "../retro/retro-prompt.ts";
import type { Answered, Author, Billed, Draft, QuestionAsk } from "./author.types.ts";
import { CHANGEABLE } from "./patch-check.ts";

const MODEL = "sonnet";
const TIMEOUT_MS = 15 * 60 * 1000;
/** The most the question itself may spend, in dollars, out of what the attempt may. */
export const QUESTION_MAX_USD = 2;
/** The length the model is asked to keep to, under the check's own. */
const ASKED_PASSAGE = 500;
const MAX_HYPOTHESIS = 300;

/** The host's own: asks with the question `prompt`, in the folder `cwd`, spending at most `maxUsd`. */
export const hostAuthor: Author = ({ prompt, cwd, maxUsd }) => askHeadless(realExecAsync, cwd, { model: MODEL, maxBudgetUsd: maxUsd, timeoutMs: TIMEOUT_MS })(prompt);

/** The question about `problem`, seen in the last `days` days, with the text of its `lesson` and the source of the `brief`. PURE. */
export function questionFor({ problem, lesson, days, brief }: QuestionAsk): string {
  const about = `\nThe problem: ${problem.label} (\`${problem.fingerprint}\`), in ${problem.tickets.length} tickets of the last ${days} days.`;
  return [
    "A coding agent is given a brief before it works on a ticket. Propose one small addition to that brief that should lower a problem that keeps coming back.",
    ...(lesson === null ? [about] : [about, `The lesson written about it: ${lesson}`]),
    ...answerRules(),
    `\nThe source of the brief, ${CHANGEABLE[0]}:\n`,
    brief,
  ].join("\n");
}

/** What the answer is to be. PURE. */
function answerRules(): string[] {
  return [
    `\nAnswer with one JSON object and nothing else: {"after": "...", "add": "...", "hypothesis": "..."}`,
    `- "after": a sentence copied exactly from inside one of the brief's texts below, which appears exactly once in the file. The addition goes right after it.`,
    `- "add": the sentences to add, at most ${ASKED_PASSAGE} characters, on one line, with no quote mark, apostrophe, backtick, backslash or \${. Only add: nothing is removed or reworded.`,
    `- "hypothesis": one sentence saying what the addition should change.`,
  ];
}

/** What a run of `claude` that printed `stdout` answered. PURE. */
export function answeredBy(stdout: string): Answered {
  const reply = replyOf(stdout);
  return { draft: reply === null ? null : draftIn(objectIn(reply)), costUsd: costIn(stdout) };
}

function draftIn(answer: unknown): Draft | null {
  const { after, add, hypothesis } = (answer ?? {}) as Readonly<Record<string, unknown>>;
  if (!isSaid(after) || !isSaid(add) || !isSaid(hypothesis)) return null;
  return { after: after.trim(), add: add.trim(), hypothesis: hypothesis.trim().replaceAll(/\s+/g, " ").slice(0, MAX_HYPOTHESIS) };
}

const isSaid = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** The `total_cost_usd` of the result on the last line of `stdout`, or null when there is none. */
function costIn(stdout: string): number | null {
  try {
    const { total_cost_usd: cost } = JSON.parse(stdout.trim().split("\n").pop() ?? "") as Billed;
    return typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null;
  } catch {
    return null;
  }
}
