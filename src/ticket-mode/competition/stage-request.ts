/**
 * The stage's request file, read field by field: a mistake in it starts nothing. PURE.
 */
import { isAbsolute } from "node:path";

import { isText, isWholeFromOne, objectOf } from "../../ticket-eval/fields.ts";
import type { Field } from "../../ticket-eval/fields.types.ts";
import type { StageRequest } from "./stage.types.ts";

const TEXT: Field = { isValid: isText, wants: "a text" };
const PATH: Field = { isValid: (value) => typeof value === "string" && isAbsolute(value), wants: "an absolute path" };
const REQUEST: Readonly<Record<string, Field>> = {
  version: { isValid: (value) => value === 1, wants: "1" },
  ticket: { isValid: () => true, wants: "" },
  step: { isValid: (value) => value === null || isWholeFromOne(value), wants: "a whole number from 1, or null" },
  repository: { isValid: (value) => typeof value === "string" && /^(?!\.\.?$)[\w.-]+$/.test(value), wants: "a repository's name, without its owner" },
  clone: PATH,
  base: TEXT,
  folder: PATH,
  attachments: { isValid: (value) => Array.isArray(value) && value.every((each) => PATH.isValid(each)), wants: "a list of absolute paths" },
  model: TEXT,
  effort: TEXT,
};
const TICKET: Readonly<Record<string, Field>> = { key: { isValid: (value) => typeof value === "string" && /^[A-Za-z0-9][\w.-]*$/.test(value), wants: "a ticket's key" }, title: TEXT, description: TEXT, branch: TEXT };

/**
 * The `value` as a stage's request. THROWS naming the `place` and the field that is wrong.
 * @param value what the file holds
 * @param place how a refusal names it
 */
export function requestOf(value: unknown, place: string): StageRequest {
  const request = objectOf(value, REQUEST, place) as StageRequest;
  objectOf(request.ticket, TICKET, `${place}: ticket`);
  return request;
}
