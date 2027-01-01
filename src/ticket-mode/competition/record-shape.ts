/**
 * What a competition's record must hold, down to each program's answer: a record read half right would lose what was spent, or stop the stage.
 */
import { isAmountOrUnknown, isText, objectOf } from "../../ticket-eval/fields.ts";
import type { Field } from "../../ticket-eval/fields.types.ts";
import type { Kinded, Program, Reviewed, Shapes, StageRecord } from "./competition.types.ts";

const PROGRAM_KEY = /^(?:build-[ab]|review-[1-9]\d*-[1-9]\d*)$/;

const isName = (value: unknown): boolean => value === "a" || value === "b";
const isNumberOrNull = (value: unknown): boolean => value === null || Number.isFinite(value);

const TEXT: Field = { isValid: isText, wants: "a text" };
const NUMBER_OR_NULL: Field = { isValid: isNumberOrNull, wants: "a number or null" };
const AMOUNT: Field = { isValid: (value) => value !== null && isAmountOrUnknown(value), wants: "a number from 0" };
/** A field whose own fields are read next, or one already read to choose them. */
const READ_NEXT: Field = { isValid: () => true, wants: "" };

const RECORD: Readonly<Record<string, Field>> = {
  version: { isValid: (value) => value === 1, wants: "1" },
  starts: { isValid: (value) => Number.isSafeInteger(value) && (value as number) >= 0, wants: "a whole number from 0" },
  startedAt: { isValid: Number.isFinite, wants: "a number" },
  programs: { isValid: Array.isArray, wants: "a list" },
  result: READ_NEXT,
};
const PROGRAM: Readonly<Record<string, Field>> = {
  key: { isValid: (value) => typeof value === "string" && PROGRAM_KEY.test(value), wants: "a builder's or a reviewer's name" },
  shareUsd: AMOUNT,
  end: READ_NEXT,
};
const ENDING: Readonly<Record<string, Field>> = {
  answer: READ_NEXT, usd: NUMBER_OR_NULL, tokens: NUMBER_OR_NULL,
  ms: { isValid: Number.isFinite, wants: "a number" },
  note: { isValid: (value) => value === undefined || isText(value), wants: "a text" },
};
const FINDING: Readonly<Record<string, Field>> = {
  candidate: { isValid: isName, wants: "a or b" },
  summary: TEXT,
  evidence: { isValid: (value) => ["command", "check", "contract", "none"].includes(value as string), wants: "command, check, contract or none" },
  shown: TEXT,
  isProven: { isValid: (value) => typeof value === "boolean", wants: "true or false" },
  quote: { isValid: (value) => value === undefined || isText(value), wants: "a text" },
};
const REVIEWED: Readonly<Record<string, Field>> = {
  findings: { isValid: (value) => value === undefined || Array.isArray(value), wants: "a list" },
  picked: { isValid: (value) => value === null || value === "tie" || isName(value), wants: "a, b, tie or null" },
  blocks: { isValid: (value) => Array.isArray(value) && value.every((name) => isName(name)), wants: "a list of a and b" },
};
const BUILT: Shapes = {
  built: {
    kind: READ_NEXT,
    isCheckPassed: { isValid: (value) => typeof value === "boolean", wants: "true or false" },
    changedLines: AMOUNT,
    patch: TEXT,
  },
  unfinished: { kind: READ_NEXT },
  lost: { kind: READ_NEXT },
};
const STOPPED = { kind: READ_NEXT, reason: TEXT };
const RESULT: Shapes = {
  winner: { ...STOPPED, candidate: { isValid: isName, wants: "a or b" }, patch: TEXT },
  person: STOPPED,
  ordinary: STOPPED,
  cancelled: STOPPED,
};

/**
 * The `value` as a competition's record. THROWS naming the `place` and the field that is wrong. PURE.
 * @param value what the record's file holds
 * @param place how a refusal names it
 */
export function recordOf(value: unknown, place: string): StageRecord {
  const record = objectOf(value, RECORD, place) as StageRecord;
  for (const [at, program] of record.programs.entries()) checkProgram(program, `${place}: program ${at + 1}`);
  if (record.result !== null) checkKind(record.result, RESULT, `${place}: result`);
  return record;
}

/** THROWS unless `value`, named `place`, is a program, whose answer fits the builder or reviewer its key names. */
function checkProgram(value: unknown, place: string): void {
  const { key, end } = objectOf(value, PROGRAM, place) as Program;
  if (end !== null) checkEnding(end, key, `${place}: end`);
}

/** THROWS unless `value`, named `place`, is how the program called `key` ended. */
function checkEnding(value: unknown, key: string, place: string): void {
  const { answer } = objectOf(value, ENDING, place);
  if (key.startsWith("build")) checkKind(answer, BUILT, `${place}: answer`);
  else checkReviewed(answer, `${place}: answer`);
}

/** THROWS unless `value`, named `place`, is a reviewer's answer, down to each finding. */
function checkReviewed(value: unknown, place: string): void {
  const { findings = [] } = objectOf(value, REVIEWED, place) as Reviewed;
  for (const [at, finding] of findings.entries()) objectOf(finding, FINDING, `${place}: finding ${at + 1}`);
}

/** THROWS unless `value`, named `place`, has the fields `shapes` gives for its kind. */
function checkKind(value: unknown, shapes: Shapes, place: string): void {
  const kind = (value as Kinded | null)?.kind;
  if (typeof kind !== "string" || !Object.hasOwn(shapes, kind)) throw new Error(`${place}: kind must be one of ${Object.keys(shapes).join(", ")}`);
  objectOf(value, shapes[kind], place);
}
