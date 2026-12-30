// @ts-check
/** module: what a tracker write refuses from a request's fields alone, before anything is read, and the limits those fields keep */
import { PRIORITIES } from "../../../plugins/contracts/tracker-records.ts";
import { WHO_CHARS } from "../../decisions/answer-decision.ts";
import { isBadName } from "../../pool/pool-answer.ts";
import type { Answer, Body } from "../index.types.ts";
import type { WhoField } from "../tracker-write-route.types.ts";

/** The most characters of a title (one line), and of a description or a comment. */
export const TITLE_CHARS = 200;
export const TEXT_CHARS = 50_000;

/** The most characters of the reason a state move, a link or an unlink is recorded with: a Decisions entry's limit. */
export const REASON_CHARS = 4000;

export const TICKET_KEY = /^[A-Za-z0-9_-]+$/;

/** A clone key as the host file names it: a repository's name, never a path. */
const CLONE_KEY = /^[A-Za-z0-9._-]+$/;

export const refuse = (status: number, error: string): Answer => [status, { error }];

export const isText = (value: unknown, most: number): value is string => typeof value === "string" && value.trim() !== "" && value.length <= most;

export const isLine = (value: unknown): value is string => isText(value, TITLE_CHARS) && !/[\r\n]/.test(value);

/**
 * `body.who` when it is given. PURE.
 * @param body the request's checked body
 */
export const whoOf = (body: Body): WhoField => (typeof body.who === "string" ? { who: body.who } : {});

/** Whether `value` is a ticket's key, or not given at all. PURE. */
const isKeyOrNone = (value: unknown): boolean => value === undefined || value === null || (typeof value === "string" && TICKET_KEY.test(value));

/** Whether `value` is a list of tickets' keys, or not given at all. PURE. */
const isKeyListOrNone = (value: unknown): boolean => value === undefined || (Array.isArray(value) && value.every((key) => typeof key === "string" && TICKET_KEY.test(key)));

/** Whether `value` is a clone key, or not given at all. PURE. */
const isCloneKeyOrNone = (value: unknown): boolean => value === undefined || (typeof value === "string" && CLONE_KEY.test(value));

/**
 * Why `body` is refused before anything else is read: no `confirm: true`, or a `who` that is not one short line. Null when neither. PURE.
 * Each write needs `confirm: true`, checked here a second time behind the MCP's own check, so a script that calls the route by hand cannot write on a default.
 * @param body the request's body
 * @param what the action the refusal names, such as linking a ticket
 */
export function commonRefusal(body: Body, what: string): string | null {
  if (body.confirm !== true) return `refused: ${what} needs confirm: true, so it is never done by a default or a guess`;
  const whoRefused = body.who !== undefined && (typeof body.who !== "string" || isBadName(body.who));
  if (whoRefused) return `who is one line of at most ${WHO_CHARS} characters`;
  return null;
}

/**
 * Why a new ticket's fields are refused, or null. PURE.
 * @param body the request's body
 */
export function ticketRefusal(body: Body): string | null {
  if (!isLine(body.title)) return `title must be one line of at most ${TITLE_CHARS} characters`;
  if (typeof body.description !== "string" || body.description.length > TEXT_CHARS) return `description must be text of at most ${TEXT_CHARS} characters`;
  if (body.priority !== undefined && !(PRIORITIES as readonly unknown[]).includes(body.priority)) return `priority must be one of ${PRIORITIES.join(", ")}`;
  if (!isKeyOrNone(body.parent)) return "parent must be a ticket's key, such as A11-475";
  if (body.unlessCovered !== undefined && typeof body.unlessCovered !== "boolean") return "unlessCovered must be true or false";
  if (!isKeyListOrNone(body.foundBy)) return "foundBy must be a list of tickets' keys, such as A11-475";
  if (!isCloneKeyOrNone(body.repo)) return "repo must be a clone key, such as agent-org";
  return null;
}
