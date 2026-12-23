/**
 * It imports nothing from this package, so the refusal (`closes-mismatch-check.ts`) and the detector that reads the same declaration share one grammar in one place.
 */

/** The keyword every declaration line begins with (not named `*_LABEL`: the gh-call inventory reads that suffix as a row label). */
export const CONSUMER_DECLARATION_KEYWORD = "Consumer-declaration:";

export type ConsumerDeclaration = {
  /** `owner/repo` of the consumer. */
  repo: string,
  /** The file in that repository, relative to its root. */
  path: string,
  /** A dotted path into the file's JSON. */
  key: string,
  /** What the key must hold, as the line wrote it. */
  value: string,
  /** 1-based line of the acceptance text it was read from. */
  line: number,
  /** The line as written, trimmed. */
  text: string,
};
export type ConsumerDeclarationError = { line: number, text: string, reason: string };
export type ConsumerDeclarations = { declarations: ConsumerDeclaration[], errors: ConsumerDeclarationError[] };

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
export function parseConsumerDeclarations(text: string): ConsumerDeclarations {
  const declarations: ConsumerDeclaration[] = [];
  const errors: ConsumerDeclarationError[] = [];
  (text ?? "").split(/\r?\n/).forEach((raw, index) => {
    const match = LINE.exec(raw);
    if (match === null) return;
    const line = index + 1;
    const written = raw.trim();
    const body = match[1].trim();
    const fail = (reason: string) => { errors.push({ line, text: written, reason }); };
    if (body === "none" || /^none\s+--/.test(body)) {
      if (!NONE_WITH_REASON.test(body)) fail("`none` states there is no consumer declaration and must say why: `none -- <reason>`");
      return;
    }
    const equals = body.indexOf("=");
    if (equals === -1) return fail("expected `<owner/repo>:<path> <key>=<value>`; there is no `=`");
    const head = body.slice(0, equals).trim().split(/\s+/);
    if (head.length !== 2) return fail("expected `<owner/repo>:<path> <key>=<value>`: one target, one space, one key, then `=`");
    const [target, key] = head;
    const value = body.slice(equals + 1).trim();
    const colon = target.indexOf(":");
    if (colon === -1) return fail("expected `<owner/repo>:<path>` before the key; there is no `:`");
    const repo = target.slice(0, colon);
    const path = target.slice(colon + 1);
    if (!REPO.test(repo)) return fail(`\`${repo}\` is not an \`owner/repo\``);
    const isUnsafePath = path === "" || !PATH.test(path) || path.startsWith("/") || path.split("/").some((part) => part === "" || part === "." || part === "..");
    if (isUnsafePath) {
      return fail(`\`${path}\` is not a file path relative to the repository's root (letters, digits, \`_ . - /\`; no \`..\`)`);
    }
    if (key.split(".").some((segment) => !KEY_SEGMENT.test(segment))) return fail(`\`${key}\` is not a dotted key path (segments of letters, digits, \`_\` and \`-\`)`);
    if (value === "") return fail(`\`${key}=\` names no value`);
    declarations.push({ repo, path, key, value, line, text: written });
  });
  return { declarations, errors };
}

/**
 * Pure. What `key` holds in `json`, as `{ found: true, value }`, or `{ found: false }` when a segment is absent or passes through a value that is
 * not an object. A key that holds JSON `null` IS found: `null` is a value the file wrote, and absent is another state.
 */
export function valueAtKey(json: unknown, key: string): { found: true, value: unknown } | { found: false } {
  let current: unknown = json;
  for (const segment of key.split(".")) {
    const isMissingSegment = typeof current !== "object" || current === null || Array.isArray(current) || !Object.hasOwn(current, segment);
    if (isMissingSegment) return { found: false };
    current = (current as Record<string, unknown>)[segment];
  }
  return { found: true, value: current };
}

/**
 * Pure. Does the file's `value` equal what the declaration wrote? A string is compared whole; a number or boolean by its JSON spelling
 * (`true`, `0.7`); an array, object or `null` by `JSON.stringify` -- so a declaration can name them, and none passes by accident.
 * @param actual the value the file holds at the key
 * @param wanted what the declaration wrote, as text
 */
export function valueMatches(actual: unknown, wanted: string): boolean {
  if (typeof actual === "string") return actual === wanted;
  return JSON.stringify(actual) === wanted;
}
