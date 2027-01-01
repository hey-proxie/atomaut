// @ts-check
/**
 * One decision file of `.atomaut/decisions/`: markdown with front matter.
 */
import { parse } from "yaml";

import { ESCALATION_IDS } from "../decisions/escalation.ts";
import type { Decision, Fields, Scope } from "./guidance.types.ts";

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SCOPE_KEYS: ReadonlySet<string> = new Set(["paths", "labels"]);
const KEYS: ReadonlySet<string> = new Set(["id", "title", "status", "question", "scope", "escalation", "source", "date", "decided-by", "review-by", "supersedes"]);

/**
 * The decision the file at `path` words; throws saying what is wrong with a file that words none.
 * @param path the file's path in its repository
 * @param text the file's text
 */
export function decisionOf(path: string, text: string): Decision {
  const match = FRONT_MATTER.exec(text.replace(/^\u{FEFF}/u, "").replaceAll(/\r\n?/g, "\n"));
  if (match === null) throw new Error("it has no front matter");
  const fields = knownFields(parse(match[1]));
  return { path, id: required(fields, "id"), title: required(fields, "title"), status: statusOf(fields), question: required(fields, "question"), ...scopeOf(fields.scope),
    ...provenanceOf(fields), supersedes: listOf(fields.supersedes), body: match[2].trim() };
}

/** The front matter `value`, refused when it has a key no decision has: a misspelled one would widen a scope or drop a review date. */
function knownFields(value: unknown): Fields {
  const fields = fieldsOf(value);
  const unknown = Object.keys(fields).find((key) => !KEYS.has(key));
  if (unknown !== undefined) throw new Error(`it has an unknown key, \`${unknown}\``);
  return fields;
}

const fieldsOf = (value: unknown): Fields => (typeof value === "object" && value !== null && !Array.isArray(value) ? value as Fields : {});

/**
 * The text of the field `name`, which the file must have.
 * @param fields the front matter
 * @param name the field's name
 */
function required(fields: Fields, name: string): string {
  const value = String(fields[name] ?? "").trim();
  if (value === "") throw new Error(`it has no \`${name}\``);
  return value;
}

/**
 * Whether the decision is in force or replaced; any other word is refused.
 * @param fields the front matter
 */
function statusOf(fields: Fields): Decision["status"] {
  const status = required(fields, "status");
  if (status !== "accepted" && status !== "superseded") throw new Error("its `status` is neither `accepted` nor `superseded`");
  return status;
}

/**
 * The scope, `paths` and `labels`; anything else is refused, since a misread scope would widen the decision to the whole repository.
 * @param value the `scope` field as it was read
 */
function scopeOf(value: unknown): Scope {
  const scope = fieldsOf(value);
  if (value !== undefined && value !== null && !isScope(scope)) throw new Error("its `scope` is not `paths` and `labels`");
  return { paths: listOf(scope.paths).map((path) => path.replaceAll(/^(?:\.?\/)+|\/+$/g, "")), labels: listOf(scope.labels) };
}

const isScope = (scope: Fields): boolean => Object.keys(scope).length > 0 && Object.keys(scope).every((key) => SCOPE_KEYS.has(key));

function provenanceOf(fields: Fields): Pick<Decision, "source" | "date" | "decidedBy" | "reviewBy" | "escalation"> {
  return { source: required(fields, "source"), date: dayOf(fields, "date"), decidedBy: required(fields, "decided-by"), reviewBy: dayOf(fields, "review-by"), ...escalationOf(fields) };
}

/**
 * The day in the field `name`, which the file must have; anything else is refused, since a date that cannot be compared never expires.
 * @param fields the front matter
 * @param name the field's name
 */
function dayOf(fields: Fields, name: string): string {
  const value = required(fields, name);
  if (!DAY.test(value)) throw new Error(`its \`${name}\` is not a YYYY-MM-DD date`);
  return value;
}

/**
 * The escalation list id the question had, when it had one.
 * @param fields the front matter
 */
function escalationOf(fields: Fields): Pick<Decision, "escalation"> {
  if (fields.escalation === undefined || fields.escalation === null) return {};
  const escalation = String(fields.escalation);
  if (!ESCALATION_IDS.includes(escalation)) throw new Error("its `escalation` is not an id of the escalation list");
  return { escalation };
}

/**
 * A field that is one text or a list of them, as a list.
 * @param value the field as it was read
 */
const listOf = (value: unknown): string[] => (value === undefined || value === null ? [] : [value].flat().map(String));
