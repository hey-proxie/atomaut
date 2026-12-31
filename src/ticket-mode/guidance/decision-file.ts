// @ts-check
/**
 * One decision file of `.atomaut/decisions/`: markdown with front matter.
 */
import { parse } from "yaml";

import type { Decision } from "./guidance.types.ts";

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

type Fields = Readonly<Record<string, unknown>>;

const fieldsOf = (value: unknown): Fields => (typeof value === "object" && value !== null && !Array.isArray(value) ? value as Fields : {});

/** The text of the field `name`, which the file must have. */
function required(fields: Fields, name: string): string {
  const value = String(fields[name] ?? "").trim();
  if (value === "") throw new Error(`it has no \`${name}\``);
  return value;
}

/** The day in the field `name`, or nothing when the file has none; anything else is refused, since a date that cannot be compared never expires. */
function dayOf(fields: Fields, name: string): string | undefined {
  if (fields[name] === undefined || fields[name] === null) return undefined;
  const value = String(fields[name]);
  if (!DAY.test(value)) throw new Error(`its \`${name}\` is not a YYYY-MM-DD date`);
  return value;
}

/** A field that is one text or a list of them, as a list. */
const listOf = (value: unknown): string[] => (value === undefined || value === null ? [] : [value].flat().map(String));

function statusOf(fields: Fields): Decision["status"] {
  const status = required(fields, "status");
  if (status !== "accepted" && status !== "superseded") throw new Error("its `status` is neither `accepted` nor `superseded`");
  return status;
}

/** The scope, `paths` and `labels`; anything else is refused, since a misread scope would widen the decision to the whole repository. */
function scopeOf(value: unknown): Pick<Decision, "paths" | "labels"> {
  const scope = fieldsOf(value);
  const known = Object.keys(scope).filter((key) => key === "paths" || key === "labels");
  if (value !== undefined && value !== null && (known.length === 0 || known.length < Object.keys(scope).length)) throw new Error("its `scope` is not `paths` and `labels`");
  return { paths: listOf(scope.paths).map((path) => path.replace(/\/+$/, "")), labels: listOf(scope.labels) };
}

/**
 * The decision the file at `path` words; throws saying what is wrong with a file that words none.
 * @param path the file's path in its repository
 * @param text the file's text
 */
export function decisionOf(path: string, text: string): Decision {
  const match = FRONT_MATTER.exec(text);
  if (match === null) throw new Error("it has no front matter");
  const fields = fieldsOf(parse(match[1]));
  const date = dayOf(fields, "date");
  const reviewBy = dayOf(fields, "review-by");
  return { path, id: required(fields, "id"), title: required(fields, "title"), status: statusOf(fields), question: required(fields, "question"), ...scopeOf(fields.scope),
    ...(date !== undefined && { date }), ...(reviewBy !== undefined && { reviewBy }), supersedes: listOf(fields.supersedes), body: match[2].trim() };
}
