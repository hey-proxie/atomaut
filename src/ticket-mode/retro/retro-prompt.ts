// @ts-check
import type { RetroItem } from "./evidence.types.ts";
import { LESSON_TEXT_MAX } from "./lessons-store.ts";
import type { Lesson, Proposal } from "./lessons-store.types.ts";
import type { HeadlessAnswer, HeadlessReply, RawProposal, RetroAnswerBody } from "./retro-prompt.types.ts";

/**
 * The fewest runs a new lesson cites. A lesson is a cause that recurs, not one run's mistake.
 */
export const RECURRING_MIN = 2;

/**
 * What a lesson never asks a worker to do: the steps the worker's brief keeps for the person (`worker-files.ts`). A lesson that asked for one would contradict the brief it is carried in.
 */
export const PERSONS_STEPS = "Never write or re-confirm a lesson that asks a worker to merge a pull request, enable auto-merge, mark a pull request ready, request a review, force-push or push to main: those are the person's, and the worker's brief forbids them. A lesson about a pull request that sat unmerged says what the worker should have done to its change, never that it should merge it; merging the base branch into the worker's own branch is the worker's, and a lesson may ask for it.";

/**
 * The prompt for `repo`'s retro: the instruction, its lessons so far and the items, one per line. PURE.
 * @param repository the repository whose retro this is
 * @param lessons the lessons the board holds for the repository so far
 * @param items what went wrong in the repository's recent runs
 */
export function retroPrompt(repository: string, lessons: readonly Lesson[], items: readonly RetroItem[]): string {
  const known = lessons.length === 0 ? "(none yet)" : lessons.map((lesson) => `- ${lesson.id}: ${lesson.text}`).join("\n");
  const read = items.map((item) => `- [${item.run}] (${item.source}) ${item.text}`).join("\n");
  return [retroInstruction(repository), "", "Existing lessons:", known, "", "What went wrong:", read].join("\n");
}

function retroInstruction(repository: string): string {
  return [
    `You are the daily retrospective of the ticket-mode workers of the repository ${repository}.`,
    "Below are what went wrong in their recent runs: reviewer findings, rounds started by red checks, cap and stand-off events, and the reasons runs were handed to a person. Each line names its run in brackets.",
    `Find the causes that RECUR: the same kind of mistake in at least ${RECURRING_MIN} different runs. For each, write one lesson: a short instruction a worker in ${repository} should follow, in one plain sentence. Ignore a one-off.`,
    "When a cause is one of the existing lessons, re-confirm it by giving that lesson's id instead of writing a new one.",
    PERSONS_STEPS,
    "",
    `Answer with JSON only, no prose: {"lessons": [{"id": "<existing id, or omit for a new lesson>", "text": "<the lesson>", "runs": ["<run>", ...]}]}. List only the runs whose lines show the cause.`,
  ].join("\n");
}

/**
 * The text the headless `claude -p --output-format json` run answered: its result's `result`. Null when stdout is not such a result. PURE.
 * @param stdout the output of the headless run; its last line is the result
 */
export function replyOf(stdout: string): string | null {
  try {
    const result = JSON.parse(stdout.trim().split("\n").pop() ?? "") as HeadlessReply | null;
    return isAnswer(result) ? result.result : null;
  } catch {
    return null;
  }
}

/** Whether `result` is a headless run's result that answered with text, not an error. PURE. */
function isAnswer(result: HeadlessReply | null): result is HeadlessAnswer {
  if (result === null || typeof result !== "object") return false;
  return typeof result.result === "string" && result.is_error !== true;
}

/**
 * The proposals in the model's `reply`, each checked against the runs it could cite (`runs`) and the ids of `lessons`: unknown runs are dropped from it, and it is dropped when it is left with
 * too few (one for a re-confirmation, {@link RECURRING_MIN} for a new lesson) or has no text. Null when the reply holds no `lessons` list: an answer that cannot be read changes nothing. PURE.
 */
export function proposalsOf(reply: string, runs: ReadonlySet<string>, lessons: readonly Lesson[]): Proposal[] | null {
  const answer = objectIn(reply) as RetroAnswerBody | null;
  if (answer === null || typeof answer !== "object" || !Array.isArray(answer.lessons)) return null;
  const ids = new Set(lessons.map((lesson) => lesson.id));
  return (answer.lessons as unknown[]).map((raw) => proposalOf(raw, runs, ids)).filter((proposal): proposal is Proposal => proposal !== null);
}

/**
 * The JSON object in a model's reply: the reply itself, or the first `{` to the last `}` when it wrapped it in a code fence or a sentence. Null when there is none. PURE.
 * @param reply the model's reply text
 */
export function objectIn(reply: string): unknown {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start === -1 || end < start) return null;
  return parseOrNull(reply.slice(start, end + 1));
}

function parseOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * One entry of the model's `lessons`, checked: its known runs, its id when it names an existing lesson, its text on one line; null when it is left with too few runs or no text. PURE.
 * The model's answer is never trusted as written, so a lesson on the board always names runs that happened.
 * @param raw one entry of the model's `lessons`, as it was parsed
 * @param runs the runs the model could cite
 * @param ids the ids of the existing lessons
 */
function proposalOf(raw: unknown, runs: ReadonlySet<string>, ids: ReadonlySet<string>): Proposal | null {
  if (raw === null || typeof raw !== "object") return null;
  const { id, text, runs: cited } = raw as RawProposal;
  const known = typeof id === "string" && ids.has(id) ? id : undefined;
  const valid = Array.isArray(cited) ? [...new Set(cited.filter((run): run is string => typeof run === "string" && runs.has(run)))] : [];
  const line = typeof text === "string" ? text.replaceAll(/\s+/g, " ").trim().slice(0, LESSON_TEXT_MAX) : "";
  if (known !== undefined) return valid.length > 0 ? { id: known, text: line, runs: valid } : null;
  return line !== "" && valid.length >= RECURRING_MIN ? { text: line, runs: valid } : null;
}
