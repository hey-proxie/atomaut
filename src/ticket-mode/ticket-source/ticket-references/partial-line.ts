// @ts-check
/** What a body's `Partial:` line says: what remains, or that nothing does, or that a merge finishes the step or the ticket. A leaf, as `ticket-references.ts` is. */
import type { PlanStep } from "../../board-view/steps/plan-steps.types.ts";
import { declaredRemains } from "../declared-remains.ts";

/** A body's `Partial:` line: what remains of the ticket after a partial pull request. A placeholder, or no words, is no declaration. */
const PARTIAL_LINE = /^\s*(?:[-*]\s+)?(?:\*\*|__)?Partial:(?:\*\*|__)?[ \t]*(\S.*)$/m;

/**
 * The words of a body's `Partial:` line, as written, or undefined when it has none.
 * @param body the pull request's body
 */
export const partialWordsOf = (body: string): string | undefined => PARTIAL_LINE.exec(body)?.[1];

/**
 * What the body's `Partial:` line says remains of the ticket, or null when the body declares the pull request complete. PURE.
 * @param body the pull request's body
 */
export const partialOf = (body: string): string | null => declaredRemains(partialWordsOf(body) ?? "");

/** Where one clause of a `Partial:` line ends: a sentence or clause break, a bracket, or a dash with a space on both sides. */
const CLAUSE_END = /[;.,()]| - | -- | — /;
/** What a worker writes after `Partial:` when nothing remains, each as the whole of a clause. */
const NOTHING_REMAINS: ReadonlySet<string> = new Set(["none", "nothing", "n/a", "na", "nil", "-", "—", "last step", "the last step", "final step", "the final step",
  "nothing remains", "nothing left", "nothing left to do", "nothing more", "no remainder", "none remain", "none remains"]);
/** What a worker may add to such a clause without naming work: that the step is the end. */
const SAYS_DONE: ReadonlySet<string> = new Set(["done", "all done", "complete", "completed", "finished", "all finished"]);

/** A clause that says the ticket completes once pull requests have merged: `the ticket completes when both have merged`. One that waits on a step (`when step 3 has merged`) is not: a step is work, not a pull request. */
const COMPLETES_ON_MERGE = /^the ticket (?:completes|is complete|is completed|closes|is done|is finished) (?:when|once) (?!.*\bstep\b).*\b(?:have|has|are|is) merged$/;
/** One thing a merge may be waited for in a clause that finishes a step: a pull request, or a word that stands for the ones named. Anything else named there is work, or a pull request no address is read from. */
const AWAITED = String.raw`(?:this pull request|a pull request|[\w.-]+\/[\w.-]+#\d+|#\d+|both|all|they|it)`;
/** What follows the subject of a clause that says a step is finished once pull requests have merged: `finishes when this pull request and a11ign/x#2 have both merged`, and nothing after it. */
const FINISHES_ON_MERGE = `(?:finishes|completes|closes|is (?:complete|completed|done|finished)) (?:when|once) ${AWAITED}(?:(?: and)? ${AWAITED})* (?:(?:have|has|are|is) (?:(?:both|all) )?merged|merges?)`;
/** The only other clause such a line may have: how far the plan already is, `step 1 of 2 is the last step finished`. */
const PROGRESS_CLAUSE = /^step \d+ of \d+(?: is(?: the last step)? (?:finished|done))?$/;
/** A pull request's web address in a `Partial:` line: its dots are not clause breaks. */
const PULL_URL = /https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/gi;
const WHOLE_PULL_URL = new RegExp(`^${PULL_URL.source}$`);
const PULL_REFERENCE = /(?<![\w/.#-])([\w.-]+\/[\w.-]+)#(\d+)\b/g;
/** A `#<n>` that names no repository: it can be no recorded address, so a line that names one is never read as complete. */
const BARE_REFERENCE = /(?<![\w.-])#\d+\b/g;

/**
 * Whether the words of a `Partial:` line say that the ticket completes once pull requests have merged : `The ticket completes when both have merged.` describes the run's own pull requests, which is no work for
 * a later run. A clause of the line (lower-cased, emphasis stripped, cut at each break, a pull request's address read whole) must say it; the other clauses do not change the answer. PURE.
 * @param words the words of a `Partial:` line, as written
 */
export function doesSayCompletesOnMerge(words: string): boolean {
  return clausesNamingPulls(words).some((clause) => COMPLETES_ON_MERGE.test(clause));
}

/**
 * The clauses of a `Partial:` line as the two readings of a merge take them: lower-cased, emphasis stripped, cut at each break, and each web address read whole, as `a pull request` for one's and `a link` for any other. PURE.
 * @param words the words of a `Partial:` line, as written
 */
const clausesNamingPulls = (words: string): string[] => words.toLowerCase().replaceAll(/[*_`]/g, "").replaceAll(/https?:\/\/[^\s,;()]*[^\s,;().]/g, (address) => (WHOLE_PULL_URL.test(address) ? "a pull request" : "a link"))
  .split(CLAUSE_END).map((clause) => clause.trim());

/**
 * Whether a `Partial:` line says that the step `step` finishes once pull requests have merged, and nothing else (HEY-524): `step 1 of 2; step 2 finishes when this pull request and <url> have both merged`. The last step
 * may be called `the ticket`. Any other clause than how far the plan already is ({@link PROGRESS_CLAUSE}) may name work left, so the answer is no. PURE.
 * @param words the words of a `Partial:` line, as written
 * @param planStep the step the clause must be about, and the plan's size
 * @param planStep.step the step's number
 * @param planStep.of the plan's size
 */
export function doesSayStepFinishesOnMerge(words: string, { step, of }: PlanStep): boolean {
  const numbered = `step ${step}(?: of ${of})?`;
  const subject = step === of ? `(?:${numbered}|the ticket)` : numbered;
  const said = new RegExp(`^${subject} ${FINISHES_ON_MERGE}$`);
  const clauses = clausesNamingPulls(words).filter((clause) => clause !== "");
  return clauses.some((clause) => said.test(clause)) && clauses.every((clause) => said.test(clause) || PROGRESS_CLAUSE.test(clause));
}

/**
 * The addresses of the pull requests a `Partial:` line names, lower-cased: `https://github.com/<owner>/<repo>/pull/<n>` for a web address or an `<owner>/<repo>#<n>` reference, and a bare `#<n>` as it is. PURE.
 * @param words the words of a `Partial:` line
 */
export function pullsNamedIn(words: string): string[] {
  const named = words.matchAll(PULL_URL).map(([, repository, number]) => `https://github.com/${repository}/pull/${number}`).toArray();
  const referenced = words.matchAll(PULL_REFERENCE).map(([, repository, number]) => `https://github.com/${repository}/pull/${number}`).toArray();
  const bare = words.match(BARE_REFERENCE) ?? [];
  return new Set([...named, ...referenced, ...bare].map((url) => url.toLowerCase())).values().toArray();
}

/**
 * Whether the words of a `Partial:` line say that nothing remains: `none; this is the last step.` is no remainder, it is the last step, which closes the ticket. Every clause of the line (lower-cased,
 * markdown emphasis stripped, cut at each break) must be a whole {@link NOTHING_REMAINS} or {@link SAYS_DONE} wording, after one `this is ` or `it is `, and at least one the former. A clause that names
 * anything else (`none, the board view remains`, `the last step; step 3 remains`, `none of the UI yet`) leaves the line a real remainder. PURE.
 * @param words the words of a `Partial:` line
 */
export function doesSayNothingRemain(words: string): boolean {
  const clauses = words.toLowerCase().replaceAll(/[*_`]/g, "").split(CLAUSE_END).map((clause) => clause.trim().replace(/^(?:this|it) is /, "")).filter((clause) => clause !== "");
  return clauses.some((clause) => NOTHING_REMAINS.has(clause)) && clauses.every((clause) => NOTHING_REMAINS.has(clause) || SAYS_DONE.has(clause));
}
