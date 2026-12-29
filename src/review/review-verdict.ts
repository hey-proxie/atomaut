import type { CommentVerdict, OpenerFields, PatchedPull } from "./review-verdict.types.ts";

/**
 * #1245: READ A REVIEW VERDICT, IN ONE PLACE.
 *
 * `git grep -ln convinced` returned six files before this one and all six were PROSE. Every session that
 * needed to know whether a PR carried a verdict retyped a matcher inside its own prompt, and **two of them
 * already disagreed**: `ceo`'s heartbeat matched `(un)?convinced`, the clock matched a bare `convinced`.
 * Both matched the same comment; one classified it correctly and one read a REFUSAL AS AN APPROVAL.
 *
 * THAT IS THE FAILURE DIRECTION THAT MATTERS. A refusal read as an approval merges; an approval read as
 * absent stalls. Nothing happening is visible and the wrong thing happening silently is not -- so the
 * boundary below is not tidiness, it is the difference between the two.
 *
 * AND IT HAS BITTEN IN BOTH DIRECTIONS IN ONE MORNING. `worker-judge` wrote `UNCONVINCED`, which a
 * case-insensitive substring read as an approval; their own `[Cc]onvinced` check then failed to see a
 * real `CONVINCED` and reported a verdict that had stood for thirty minutes as absent. One convention,
 * two ad-hoc readers, two opposite wrong answers.
 */

/**
 * Verdict words this parser knows, longest first so `unconvinced` is never read as `convinced`.
 *
 * THE ADVERB GAP, found by `worker-capture` on review: `not\s+convinced` requires ADJACENCY, so
 * "not yet convinced" and "I am not entirely convinced" matched the bare word and read as APPROVALS —
 * the exact direction this file exists to stop. My own fixture put the adverb AFTER ("not convinced
 * yet"), which is the phrasing that survives adjacency; the one that breaks it is the adverb BEFORE.
 *
 * LATENT RATHER THAN LIVE, measured: across the 40 most recent PRs and 64 comments, `not <word>
 * convinced` appears 0 times. **That is exactly what was true of `UNCONVINCED` until yesterday.**
 *
 * THE THREE-WORD BOUND IS A CHOICE, NOT AN OVERSIGHT. Unbounded `.*?` swings the failure the other way:
 * it would read "I am not going to pretend I am convinced by the first draft, but at this head:
 * convinced" as a refusal. Three words covers the adverbs people write and leaves "this does not mean
 * the reviewer was convinced" reading as `convinced`, which is right.
 *
 * THE HYPHEN IS A SEPARATOR TOO (agent-org#1659). `not\s+` needed whitespace, so `not-convinced` matched only
 * the bare word (`\b` falls between `-` and `c`) and read as an APPROVAL; `not-yet-convinced` did the same.
 * Reviewers write the hyphen form, and this file's own return type names `not-convinced`. The separator
 * class `[\s-]` is used wherever the phrase is joined, and the bound still counts WORDS, not separators.
 */
const WORDS = /\b(un-?convinced|not[\s-]+(?:\w+[\s-]+){0,3}convinced|convinced)\b/i;

/**
 * `needs a decision` (HEY-82), READ IN THE OPENER'S OWN VERDICT PLACE ALONE, right after its first colon: unlike `convinced`, the words are ordinary prose anywhere else ("this needs a decision").
 * It is neither an approval nor a block: the reviewer would block only on a departure from a plan decision whose premise the pull request shows is false, which no worker can resolve.
 */
const NEEDS_DECISION = /^[^:]*:[\s*]*(needs[\s-]+a[\s-]+decision)\b/i;

/** An opener that says a comment is a VERDICT at all. Three are in use; the fourth is already coming. */
const OPENER = /\b(?:Review|Re-read)\s+(?:of|at)\b/i;

/**
 * #1259: THE HEAD AND THE AUTHOR, READ FROM THE VERDICT'S OWN OPENER LINE AND NOWHERE ELSE.
 *
 * A clock does not ask "is there a verdict" but "is there a verdict AT THIS HEAD, FROM A REVIEWER WHO IS NOT
 * ME". The word had one parser (#1245); the other two fields were still retyped per session, and on #1244 a
 * genuine `Re-read of \`94d6e948\` — **convinced**.` stalled a PR for thirty minutes because it named no
 * author and a hand-typed matcher required one.
 *
 * ONLY THE OPENER LINE, because a verdict's body routinely quotes other shas and other people ("my first
 * not-convinced at `84aa8c0f`", "found by worker-capture"), and a field read from the body would be a
 * confident wrong answer where the absent one is at least visible.
 *
 * ABSENT IS `null`, AND IT IS RETURNED, NEVER DEFAULTED. A clock that read a missing author as "someone else"
 * would mark a PR ready on its author's own comment; `null` makes that caller decide.
 */
const HEAD = /`([0-9a-f]{7,40})`/i;
const AUTHOR = /\bby\s+`?([A-Za-z][\w-]*)`?/;

/**
 * #1324: EACH FIELD PREFERS THE CONVENTION'S OWN SPELLING, AND FALLS BACK TO THE FIRST MATCH ABOVE.
 *
 * `**Review of #1301 (ci run \`34764381448\`) at \`b2fa1fa6\`, prompted by ceo, by worker-x: convinced.**`
 * read as head `34764381448` and author `ceo`. The run id fails closed (no such head); the author fails OPEN,
 * because a clock asking "is this verdict from someone other than the PR's author" sees `ceo` on worker-x's
 * own verdict. So the head is the sha after `at`/`of`, and the author is the `by <name>` a colon closes.
 * The fallbacks keep a line written outside the convention readable, and absent still returns `null`.
 */
const HEAD_AFTER_AT = /\b(?:at|of)\s+`([0-9a-f]{7,40})`/i;
const AUTHOR_IN_CONVENTION = /,\s*by\s+`?([A-Za-z][\w-]*)`?:/;

/**
 * Whether a verdict's head names the PR's head. PREFIX, EITHER WAY ROUND -- see the header.
 * @param stated the head a verdict names, or `null`
 * @param actual the head it is compared with
 */
export function headMatches(stated: string | null, actual: string) {
  if (!stated || !actual) return false;
  const statedLower = stated.toLowerCase();
  const actualLower = actual.toLowerCase();
  return statedLower.startsWith(actualLower) || actualLower.startsWith(statedLower);
}

/**
 * The verdict a comment carries.
 *
 * `unrecognised` is a RETURNED VALUE, never a silent null: a comment that opens like a verdict and whose
 * word matches nothing known is the next drift arriving, and a parser that answers `null` for it says the
 * same thing it says for a comment that is not a verdict at all. Those are different facts.
 *
 * THIS ANSWERS "WHAT VERDICT DOES THIS COMMENT CARRY", NEVER "IS THIS COMMENT A VERDICT". `OPENER` is
 * consulted only when no word matched, so it can RESCUE an unknown word and can never REJECT a mention:
 * over the same 64-comment corpus the parser calls 4 non-verdicts `convinced`. Gating on the opener would
 * fail worse -- a verdict written without a header would go invisible -- so the limit is stated here
 * rather than closed.
 *
 * `body` is the comment's text. `head` and `author` come from the opener line only (#1259) and are `null` when that line does not carry them.
 *
 * @returns
 */
export function reviewVerdict(body: string): CommentVerdict {
  const text = typeof body === "string" ? body : "";
  const opener = openerLine(text);
  const fields = openerFields(opener);
  return needsDecisionReading(opener, fields) ?? wordReading(text, fields) ?? unmatchedReading(text, fields);
}

/** @param text @returns {string | null} the first line that opens like a verdict */
function openerLine(text: string): string | null {
  return text.split("\n").find((line) => OPENER.test(line)) ?? null;
}

function openerFields(opener: string | null): OpenerFields {
  return {
    head: opener ? firstCapture(opener, [HEAD_AFTER_AT, HEAD]) : null,
    author: opener ? firstCapture(opener, [AUTHOR_IN_CONVENTION, AUTHOR]) : null,
  };
}

function needsDecisionReading(opener: string | null, fields: ReturnType<typeof openerFields>): ReturnType<typeof reviewVerdict> | null {
  const asked = opener ? NEEDS_DECISION.exec(opener) : null;
  return asked ? { verdict: "needs-decision", word: asked[1], head: fields.head, author: fields.author } : null;
}

/**
 * NEGATION IS A SEPARATE MECHANISM FROM THE BOUNDARY, and conflating them is how one gets fixed by
 * breaking the other. `\bconvinced\b` is TRUE for "not convinced yet" and correctly so -- the word IS
 * present. What decides the verdict is which of the three alternatives of `WORDS` matched in `text`; `fields` are the opener's head and author.
 */
function wordReading(text: string, fields: ReturnType<typeof openerFields>): ReturnType<typeof reviewVerdict> | null {
  const match = WORDS.exec(text);
  if (match === null) return null;
  const word = match[0].toLowerCase().replaceAll(/\s+/g, " ");
  return { verdict: word === "convinced" ? "convinced" : "not-convinced", word: match[0], head: fields.head, author: fields.author };
}

function unmatchedReading(text: string, fields: ReturnType<typeof openerFields>): ReturnType<typeof reviewVerdict> {
  if (OPENER.test(text)) return { verdict: "unrecognised", word: null, head: fields.head, author: fields.author };
  return { verdict: "none", word: null, head: fields.head, author: fields.author };
}

/** The capture of the first of `patterns` that matches `line`, or `null` when none does. */
function firstCapture(line: string, patterns: RegExp[]): string | null {
  for (const pattern of patterns) {
    const match = pattern.exec(line);
    if (match) return match[1];
  }
  return null;
}

/**
 * #3045: THE HEADS THAT ARE THE SAME WORK AS THE CURRENT ONE -- the current head first, then every other head whose patch id
 * (`pr.patchIds`, oid -> id, attached by `withPatchIds`) equals its own. A verdict at any of them STANDS.
 *
 * AN UNREAD PATCH IS NEVER AN EQUAL ONE: when the current head's id is missing the answer is the current head alone, which is what
 * a gate without this read did, and a head whose own id is missing is left out. Absence of a reading is not a reading of equality.
 *
 * @param pr @returns {string[]}
 */
export function equivalentHeads(pr: PatchedPull): string[] {
  const head = String(pr?.headRefOid ?? "");
  if (head === "") return [];
  const ids = pr?.patchIds ?? {};
  if (typeof ids[head] !== "string") return [head];
  return [head, ...Object.keys(ids).filter((oid) => oid !== head && ids[oid] === ids[head])];
}
