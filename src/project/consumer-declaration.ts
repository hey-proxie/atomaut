/**
 * It imports nothing from this package, so the refusal (`closes-mismatch-check.ts`) and the detector that reads the same declaration share one grammar in one place.
 */

import type { ConsumerDeclaration, ConsumerDeclarationError, ConsumerDeclarations, DeclarationFields, DeclarationTarget, KeyRead, LineAt } from "./consumer-declaration.types.ts";

/** The keyword every declaration line begins with (not named `*_LABEL`: the gh-call inventory reads that suffix as a row label). */
export const CONSUMER_DECLARATION_KEYWORD = "Consumer-declaration:";

/** A label met mid-line is prose describing the mechanism, not a declaration. */
const LINE = /^\s*(?:[-*]\s+)?Consumer-declaration:(.*)$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** The path and every key segment are a closed character set, since the path goes into a request URL and a pull request's text is adversarial input. */
const PATH = /^[A-Za-z0-9_.\-/]+$/;
const KEY_SEGMENT = /^[A-Za-z0-9_-]+$/;
const NONE_WITH_REASON = /^none\s+--\s+\S/;

/**
 * Pure. Every declaration line of `text`, and every line that began as one and could not be read.
 * A line that begins with the label and does not fit is an error, never skipped, because a typo that read as no declaration would pass silently.
 * Prose is not read: a sentence saying a declaration was missing was once ignored, so each option needs its own structured line.
 * An option added with no line is not seen here, because nothing can tell that a consumer must use it; the detector checks that by another route.
 * The key is read from the JSON at `<path>` on the default branch of `<owner/repo>`.
 * @param text the acceptance file's text
 */
export function parseConsumerDeclarations(text = ""): ConsumerDeclarations {
  const declarations: ConsumerDeclaration[] = [];
  const errors: ConsumerDeclarationError[] = [];
  const reads = text.split(/\r?\n/).map((raw, index) => readDeclarationLine(raw, index + 1));
  for (const read of reads) {
    if (read === null) continue;
    if ("reason" in read) errors.push(read);
    else declarations.push(read);
  }
  return { declarations, errors };
}

function readDeclarationLine(raw: string, line: number): ConsumerDeclaration | ConsumerDeclarationError | null {
  const match = LINE.exec(raw);
  if (match === null) return null;
  const at = { line, text: raw.trim() };
  const body = match[1].trim();
  if (body === "none" || /^none\s+--/.test(body)) {
    return NONE_WITH_REASON.test(body) ? null : declarationError(at, "`none` states there is no consumer declaration and must say why: `none -- <reason>`");
  }
  return readDeclarationBody(body, at);
}

function readDeclarationBody(body: string, at: LineAt): ConsumerDeclaration | ConsumerDeclarationError {
  const equals = body.indexOf("=");
  if (equals === -1) return declarationError(at, "expected `<owner/repo>:<path> <key>=<value>`; there is no `=`");
  const head = body.slice(0, equals).trim().split(/\s+/);
  if (head.length !== 2) return declarationError(at, "expected `<owner/repo>:<path> <key>=<value>`: one target, one space, one key, then `=`");
  const [target, key] = head;
  return readTarget({ target, key, value: body.slice(equals + 1).trim() }, at);
}

function readTarget(parts: DeclarationTarget, at: LineAt): ConsumerDeclaration | ConsumerDeclarationError {
  const colon = parts.target.indexOf(":");
  if (colon === -1) return declarationError(at, "expected `<owner/repo>:<path>` before the key; there is no `:`");
  return checkDeclaration({ repo: parts.target.slice(0, colon), path: parts.target.slice(colon + 1), key: parts.key, value: parts.value }, at);
}

function checkDeclaration(fields: DeclarationFields, at: LineAt): ConsumerDeclaration | ConsumerDeclarationError {
  const { repo, path, key, value } = fields;
  if (!REPO.test(repo)) return declarationError(at, `\`${repo}\` is not an \`owner/repo\``);
  if (!isSafePath(path)) return declarationError(at, `\`${path}\` is not a file path relative to the repository's root (letters, digits, \`_ . - /\`; no \`..\`)`);
  if (key.split(".").some((segment) => !KEY_SEGMENT.test(segment))) return declarationError(at, `\`${key}\` is not a dotted key path (segments of letters, digits, \`_\` and \`-\`)`);
  if (value === "") return declarationError(at, `\`${key}=\` names no value`);
  return { repo, path, key, value, line: at.line, text: at.text };
}

function isSafePath(path: string): boolean {
  if (path === "" || !PATH.test(path) || path.startsWith("/")) return false;
  return path.split("/").every((part) => !["", ".", ".."].includes(part));
}

function declarationError(at: LineAt, reason: string): ConsumerDeclarationError {
  return { line: at.line, text: at.text, reason };
}

/**
 * Pure. What `key` holds in `json`, as `{ found: true, value }`, or `{ found: false }` when a segment is absent or passes through a value that is
 * not an object. A key that holds JSON `null` IS found: `null` is a value the file wrote, and absent is another state.
 */
export function valueAtKey(json: unknown, key: string): KeyRead {
  let current: unknown = json;
  for (const segment of key.split(".")) {
    if (isMissingSegment(current, segment)) return { found: false };
    current = (current as Record<string, unknown>)[segment];
  }
  return { found: true, value: current };
}

function isMissingSegment(current: unknown, segment: string): boolean {
  return typeof current !== "object" || current === null || Array.isArray(current) || !Object.hasOwn(current, segment);
}

/**
 * Pure. Does the file's `value` equal what the declaration wrote? A string is compared whole; a number or boolean by its JSON spelling
 * (`true`, `0.7`); an array, object or `null` by `JSON.stringify` -- so a declaration can name them, and none passes by accident.
 * @param actual the value the file holds at the key
 * @param wanted what the declaration wrote, as text
 */
export function doesValueMatch(actual: unknown, wanted: string): boolean {
  if (typeof actual === "string") return actual === wanted;
  return JSON.stringify(actual) === wanted;
}
