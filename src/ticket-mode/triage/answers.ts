// @ts-check
/**
 * What a session's answer says, read strictly (HEY-675): the notes it judged are workers' words, so nothing an answer holds is taken that the shape here does not name. PURE.
 */
import { attempt } from "../../lib/attempt.ts";
import { ESCALATION_IDS } from "../decisions/escalation.ts";
import type { FieldRule, JudgeAnswer } from "./answers.types.ts";
import type { Group, Judgement, Proof, SecondLook } from "./triage.types.ts";

export const VERDICTS = ["fixed", "duplicate", "out-of-date", "file", "small", "unsure"] as const;
export const IMPORTANCES = ["urgent", "high", "medium", "low"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** Whether `value` is a string that says something. */
const isText = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";
const oneOf = (list: readonly string[]) => (value: unknown): boolean => typeof value === "string" && list.includes(value);

const needed = (check: FieldRule["check"]): FieldRule => ({ check });
const optional = (check: FieldRule["check"]): FieldRule => ({ check, isOptional: true });

const isPullProof = (value: unknown): boolean => fits(value, { pull: needed(isText) });

/** Whether `record` has every required field of `rules`, no field they do not name, and each as its rule says. */
function fits(record: unknown, rules: Readonly<Record<string, FieldRule>>): record is Record<string, unknown> {
  if (!isRecord(record) || Object.keys(record).some((key) => !Object.hasOwn(rules, key))) return false;
  return Object.entries(rules).every(([key, { check, isOptional }]) => (record[key] === undefined || record[key] === null ? isOptional === true : check(record[key])));
}
const isLineProof = (value: unknown): boolean => fits(value, { repository: needed(isText), path: needed(isText), line: needed(Number.isInteger), text: needed(isText) });
const isProof = (value: unknown): value is Proof => isPullProof(value) || isLineProof(value);

const JUDGEMENT: Readonly<Record<string, FieldRule>> = {
  id: needed(isText), verdict: needed(oneOf(VERDICTS)), impact: needed(isText), importance: needed(oneOf(IMPORTANCES)),
  escalation: optional(oneOf(ESCALATION_IDS)), proof: optional(isProof), replacedBy: optional(isText), duplicateOf: optional(isText), settledBy: optional(isText),
};

/** `value` without the fields a session left null. */
const withoutNulls = (value: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(value).filter(([, each]) => each !== null));

/**
 * The judgements of `text` on the notes `ids`. An entry with an unknown id or field, or a value off its list, is refused; a note judged twice has no judgement. Null when the answer is no list at all.
 * @param text what the session answered
 * @param ids the notes it was asked about
 */
export function judgementsIn(text: string, ids: readonly string[]): JudgeAnswer | null {
  const list = jsonIn(text);
  if (!Array.isArray(list)) return null;
  const asked = new Set(ids);
  const valid = list.filter((each) => fits(each, JUDGEMENT) && asked.has(each.id as string)).map((each) => withoutNulls(each) as Judgement);
  const seen = list.flatMap((each) => (isRecord(each) ? [each.id] : []));
  const isOnce = ({ id }: Judgement): boolean => seen.indexOf(id) === seen.lastIndexOf(id);
  const judgements = valid.filter(isOnce);
  return { judgements, refused: list.length - judgements.length };
}

/**
 * The JSON an answer holds: the whole text, or the one fenced block in it; undefined when neither parses. With two blocks nobody can say which is the answer and which is quoted from a note, so neither is.
 * @param text what the session answered
 */
export function jsonIn(text: string): unknown {
  const [fenced, ...others] = text.matchAll(/```(?:json)?[ \t]*\n([\s\S]*?)\n```/g);
  for (const candidate of [text, others.length === 0 ? fenced?.[1] : undefined]) {
    const parsed = attempt((): unknown => JSON.parse(candidate ?? ""));
    if (parsed.ok) return parsed.value;
  }
  return undefined;
}

/**
 * The second reader's answer; anything but a plain `agrees` or `disagrees` with a reason is a look that did not run.
 * @param text what the reader answered
 */
export function secondLookIn(text: string): SecondLook {
  const answer = jsonIn(text);
  if (fits(answer, { answer: needed(oneOf(["agrees", "disagrees"])), reason: needed(isText) })) return answer as SecondLook;
  return { answer: "not-run", reason: "the second reader gave no answer in the shape asked" };
}

const GROUP: Readonly<Record<string, FieldRule>> = {
  title: needed(isText), cause: needed(isText), repository: needed(isText), ids: needed((value) => Array.isArray(value) && value.length > 0 && value.every(isText)),
  servesGoal: needed((value) => typeof value === "boolean"),
};

/**
 * The groups of the grouping session's answer, or null when it is no `{ groups }`. A group of another shape is left out.
 * @param text what the session answered
 */
export function groupsIn(text: string): Group[] | null {
  const answer = jsonIn(text);
  if (!fits(answer, { groups: needed(Array.isArray) })) return null;
  return (answer.groups as unknown[]).filter((each) => fits(each, GROUP)) as Group[];
}
