// @ts-check
/**
 * A person's typing into a run's pane (HEY-5): the `input` action of a queued run, a POST with exactly one of `{ text }`, `{ keys }` or `{ choice }`.
 *
 * The pool types and records it (`pool-pane-input.ts`); this route holds the body to what may be typed. A bad body is a 400 that says what is allowed, a board whose pool types into no pane a 501, and the pool's refusals
 * keep their status. The path is a queued run's action, so the ticket hook refuses it to every run (`BOARD_ROUTE_REFUSAL`).
 */
import { MAX_PANE_KEYS, MAX_PANE_TEXT, PANE_KEYS, type PaneKey } from "./pane-input-limits.ts";
import { PaneInputRefusal } from "./pool-pane-input.ts";
import type { PaneInput } from "./pool-pane-input.types.ts";
import type { PaneType, Body, Parsed } from "./pane-input-route.types.ts";
import type { ErrorBody, LineText } from "./pane-input-route.types.ts";

const INPUTS = ["text", "keys", "choice"] as const;

/** Any control character: a newline submits a line early, and an escape sequence is a key, not text. */
const CONTROL = /[\u{0}-\u{1f}\u{7f}]/u;

/**
 * The `input` action of a run: type what the body names into its pane.
 *
 * @param type the pool's typing, absent on a board whose pool types into no pane
 * @param key the run's ticket
 * @param body the request's body
 */
export async function paneInputRoute(type: PaneType | undefined, key: string, body: Body): Promise<[number, unknown]> {
  const parsed = paneInputOf(body);
  if ("error" in parsed) return [400, { error: parsed.error }];
  if (type === undefined) return [501, { error: "this board's pool types into no pane" }];
  return typedBy(type, key, parsed.input);
}

/**
 * The input a body names, or why it names none. PURE.
 *
 * @param body the request's body
 */
function paneInputOf(body: Body): Parsed {
  const given = INPUTS.filter((name) => body[name] !== undefined);
  if (given.length !== 1) return { error: `give exactly one of ${INPUTS.join(", ")}` };
  const [name] = given;
  if (name === "keys") return keysOf(body.keys);
  const read = lineOf(name, name === "choice" ? asWords(body.choice) : body.text);
  if ("error" in read) return read;
  return { input: name === "text" ? { kind: "text", text: read.line } : { kind: "choice", choice: read.line } };
}

/**
 * A value as the keys of one call, or why it is not. PURE.
 *
 * @param value the body's `keys`
 */
function keysOf(value: unknown): Parsed {
  const isListOfAllowedSize = Array.isArray(value) && value.length > 0 && value.length <= MAX_PANE_KEYS;
  if (isListOfAllowedSize && value.every(isKey)) return { input: { kind: "keys", keys: value } };
  return { error: `keys must be a list of 1 to ${MAX_PANE_KEYS} of ${PANE_KEYS.join(", ")}` };
}

const isKey = (value: unknown): value is PaneKey => (PANE_KEYS as readonly unknown[]).includes(value);

/** A `value` that is a choice's number, as the words the pool reads it by; any other value as it was. PURE. */
const asWords = (value: unknown): unknown => (Number.isSafeInteger(value) && Number(value) > 0 ? String(value) : value);

/**
 * A value as one line a person may type, or why it is not one. PURE.
 *
 * @param name the body's field, named in the reason
 * @param value what it holds
 */
function lineOf(name: "text" | "choice", value: unknown): Readonly<LineText> | Readonly<ErrorBody> {
  if (typeof value !== "string" || value.trim() === "") return { error: `${name} must be a non-empty string${name === "choice" ? " or the number of a choice" : ""}` };
  if (CONTROL.test(value)) return { error: `${name} must be one line with no control character: a new line typed into a pane submits it early` };
  if (value.length > MAX_PANE_TEXT) return { error: `${name} must be at most ${MAX_PANE_TEXT} characters` };
  return { line: value };
}

/**
 * The pool's answer to one input, its refusals with their status.
 *
 * @param type the pool's typing
 * @param key the run's ticket
 * @param input what to type
 */
async function typedBy(type: PaneType, key: string, input: PaneInput): Promise<[number, unknown]> {
  try {
    return [200, await type(key, input)];
  } catch (error) {
    if (error instanceof PaneInputRefusal) return [error.status, { error: error.message }];
    throw error;
  }
}
