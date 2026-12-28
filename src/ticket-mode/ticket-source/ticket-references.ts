// @ts-check
/**
 * This file is a leaf on purpose: it must import nothing from `pr-open-ticket.ts` or the acceptance module. Those two import the grammar from here, so a second import back would form a cycle.
 */
import type { Keywords } from "../../plugins/contracts/tracker-records.types.ts";
import type { PlanStep } from "../board-view/plan-steps.types.ts";
import { declaredRemains } from "./declared-remains.ts";
import type { CloseReport, ClosingMention, Declaration, LineReference } from "./ticket-references.types.ts";

/**
 * A `Closes` or `Refs` line, at the start of a line, as a worker writes it, with or without bold around its verb: the tracker's two words.
 * @param keywords the tracker's two words
 * @param keywords.closing the tracker's closing word
 * @param keywords.nonClosing the tracker's non-closing word
 */
const referenceLine = ({ closing, nonClosing }: Keywords): RegExp => new RegExp(
  String.raw`^[ \t]*(?:[-*>][ \t]+)?(?:\*\*|__)?(${escapeRegExp(closing)}|${escapeRegExp(nonClosing)})(?:\*\*|__)?:?(?:\*\*|__)?[ \t]+(\S.*)$`, "gm");
const escapeRegExp = (word: string): string => RegExp.escape(word);
/** A ticket's key, or a pull request's `#N`, as one word of a reference, with the markdown or punctuation a worker wraps it in. */
const REFERENCED = /^[*_`(]*([A-Za-z][A-Za-z0-9]*-\d+|#\d+)[*_`).,;:]*$/;
/** A body's `Partial:` line: what remains of the ticket after a partial pull request. A placeholder, or no words, is no declaration. */
const PARTIAL_LINE = /^\s*(?:[-*]\s+)?(?:\*\*|__)?Partial:(?:\*\*|__)?[ \t]*(\S.*)$/m;

/**
 * The words of a body's `Partial:` line, as written, or undefined when it has none.
 * @param body the pull request's body
 */
const partialWordsOf = (body: string): string | undefined => PARTIAL_LINE.exec(body)?.[1];

/**
 * What the body's `Partial:` line says remains of the ticket, or null when the body declares the pull request complete. PURE.
 * @param body the pull request's body
 */
const partialOf = (body: string): string | null => declaredRemains(partialWordsOf(body) ?? "");

/** Where one clause of a `Partial:` line ends: a sentence or clause break, a bracket, or a dash with a space on both sides. */
const CLAUSE_END = /[;.,()]| - | -- | — /;
/** What a worker writes after `Partial:` when nothing remains, each as the whole of a clause. */
const NOTHING_REMAINS: ReadonlySet<string> = new Set(["none", "nothing", "n/a", "na", "nil", "-", "—", "last step", "the last step", "final step", "the final step",
  "nothing remains", "nothing left", "nothing left to do", "nothing more", "no remainder", "none remain", "none remains"]);
/** What a worker may add to such a clause without naming work: that the step is the end. */
const SAYS_DONE: ReadonlySet<string> = new Set(["done", "all done", "complete", "completed", "finished", "all finished"]);

/** How many characters of a `Partial:` line a refusal quotes. */
const SHOWN_WORDS = 60;
const cutAt = (text: string, length: number): string => text.length > length ? `${text.slice(0, length)}...` : text;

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
 * What one pull request's body declares of the ticket `key`, or null when it declares nothing: the `Partial:` line's words when it has one, whatever closing words the same body carries (a partial body that
 * quoted one is still partial); else `closes` when a reference line with the tracker's closing keyword names `key`. `Refs <KEY>` alone, a body that names no ticket, an empty body and a closing
 * keyword of another ticket declare nothing. A `Partial:` line that says nothing remains ({@link doesSayNothingRemain}) is `closes`, with or without a closing line. It reads the grammar `pr:open` and CI's `closes` report read, and adds none. PURE.
 * @param body the pull request's body
 * @param key the ticket's key
 * @param keywords the tracker's two words
 */
export function declarationOf(body: string, key: string, keywords: Keywords): Declaration | null {
  if (doesSayNothingRemain(partialWordsOf(body) ?? "")) return { kind: "closes" };
  const remains = partialOf(body);
  if (remains !== null) return { kind: "partial", remains };
  const isCloses = referencesIn(body, keywords).some(({ verb, names }) => verb === keywords.closing && names.some((name) => isSameKey(name, key)));
  return isCloses ? { kind: "closes" } : null;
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

/** A ticket's key, as the tracker writes it, inside a longer text. */
const KEY_IN_TEXT = String.raw`[A-Za-z][A-Za-z0-9]*-\d+\b`;

/**
 * Every word `keywords` completes a ticket by anywhere in a body: its `closingWords`, and always its closing keyword, which completes a ticket too. PURE.
 * @param keywords the tracker's two words
 * @param keywords.closing the tracker's closing word
 * @param keywords.closingWords the tracker's other words that complete a ticket, if any
 */
export const closingWordsOf = ({ closing, closingWords = [] }: Keywords): readonly string[] => new Set([closing, ...closingWords].map((word) => word.toLowerCase())).values().toArray();

/**
 * Whether two ticket keys are one ticket's, whatever case a body writes them in. PURE.
 * @param a a ticket key
 * @param b the other ticket key
 */
const isSameKey = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * Whether `name` is the key of another ticket of `key`'s team (`A11-31` beside `A11-74`), whatever case a body writes them in. PURE.
 * @param name a ticket key a body names
 * @param key the ticket's own key
 */
const isTeammate = (name: string, key: string): boolean => !isSameKey(name, key) && name.slice(0, name.lastIndexOf("-")).toLowerCase() === key.slice(0, key.lastIndexOf("-")).toLowerCase();

/**
 * A body's `Closes` and `Refs` lines: each verb, the first word after it, and the ticket keys or pull request numbers its words name. A reason after a dash is not a name, and a word that is not a key is not one either.
 * @param body the pull request's body
 * @param keywords the tracker's two words
 */
export function referencesIn(body: string, keywords: Keywords): LineReference[] {
  return body.matchAll(referenceLine(keywords)).map(([, verb, rest]) => {
    const [named, ...reasons] = rest.split(/\s(?:--|—)\s/);
    const words = named.split(/[\s,;]+/).filter((word) => word !== "");
    const reason = reasons.join(" — ").trim();
    return { verb, first: words[0] ?? "", names: words.map((word) => REFERENCED.exec(word)?.[1]).filter((name): name is string => name !== undefined), reason };
  }).toArray();
}


export const refuse = (line: string): CloseReport => ({ ok: false, lines: [line] });

/** A ticket's key as the tracker writes it (`A11-127`), and nothing else: not a pull request's `#N`, which `REFERENCED` also reads. */
const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

/**
 * Whether a word is a ticket's key in full, as the tracker writes it. PURE.
 * @param word the word to test
 */
export const isTicketKey = (word: string): boolean => TICKET_KEY.test(word);

/**
 * The ticket key a reference's first word names, markdown and punctuation around it ignored, or undefined when that word is no ticket's key.
 * @param word the first word of a reference
 */
const keyOfFirstWord = (word: string): string | undefined => {
  const name = REFERENCED.exec(word)?.[1];
  return name !== undefined && isTicketKey(name) ? name : undefined;
};

/**
 * THE `closes` REPORT IN CI, where no ticket is known to compare with: the same report as `ticketClosesReport`, for the one ticket the body names. A reference names a
 * ticket by its FIRST word, as a worker writes it (`Closes A11-127`), so `Closes the SHA-256 bug` names none. That ticket is the one the first closing line names, else the
 * first a non-closing line does. Null, so the row report's verdict stands, when the body names no ticket, or when any closing line names something else first: a row's
 * `#N` (a row that was tried and got wrong must not be read past), `none` with no reason, or prose. A `Closes: none — <reason>` line declares no row and names no ticket, so it is not a closing line that names something else. PURE.
 * @param body the pull request's body
 * @param keywords the tracker's two words
 */
export function namedTicketClosesReport(body: string, keywords: Keywords): CloseReport | null {
  const references = referencesIn(body, keywords).map(({ verb, first, reason }) => ({ verb, first, reason, key: keyOfFirstWord(first) }));
  const closing = references.filter(({ verb, first, reason }) => verb === keywords.closing && (!isNone(first) || reason === ""));
  if (closing.some(({ key }) => key === undefined)) return null;
  const key = (closing[0] ?? references.find(({ key: named }) => named !== undefined))?.key;
  return key === undefined ? null : ticketClosesReport(body, key, keywords);
}

/**
 * THE `closes` REPORT FOR A TICKET, replacing a row's: the body names its ticket with the tracker's closing keyword when the pull request completes it,
 * or with its non-closing keyword and a `Partial: <what remains>` line when it is partial. The closing keyword completes the ticket when the pull
 * request merges, so the report says which it found. `Closes: none`, a `Partial:` line that says nothing remains (the last step closes), a closing keyword of any other ticket, a partial pull request that says it is
 * complete, and a body that names no ticket are refused. A non-closing keyword of another ticket is no refusal. Another ticket is one of this ticket's team: `fixes UTF-8 handling` and `implements ISO-8601` name no ticket, and the tracker acts on none.
 * @param body the pull request's body
 * @param key the ticket's key
 * @param keywords the tracker's two words
 */
export function ticketClosesReport(body: string, key: string, keywords: Keywords): CloseReport {
  return refusalOfWrongCloses(body, key, keywords) ?? verdictOfNamedTicket(body, key, keywords);
}

function refusalOfWrongCloses(body: string, key: string, keywords: Keywords): CloseReport | null {
  return refusalOfNoneLine(body, key, keywords) ?? refusalOfNothingRemains(body, key, keywords) ?? refusalOfOtherTicket(body, key, keywords) ?? refusalOfTeammate(body, key, keywords);
}

function refusalOfNothingRemains(body: string, key: string, keywords: Keywords): CloseReport | null {
  const partialWords = partialWordsOf(body)?.trim() ?? "";
  if (!doesSayNothingRemain(partialWords)) return null;
  return refuse(`CLOSES: REFUSED -- the \`Partial:\` line says nothing remains ("${cutAt(partialWords, SHOWN_WORDS)}"). The last step closes the ticket: write \`${keywords.closing} ${key}\` and no \`Partial:\` line (A11-239).`);
}

function refusalOfOtherTicket(body: string, key: string, keywords: Keywords): CloseReport | null {
  const { closing } = keywords;
  const others = referencesIn(body, keywords).filter(({ verb }) => verb === closing).flatMap(({ names }) => names).filter((name) => name !== key);
  if (others.length === 0) return null;
  return refuse(`CLOSES: REFUSED -- \`${closing} ${others.join(", ")}\` names a ticket other than ${key}. \`${closing}\` completes the ticket it names when the pull request `
    + `merges, so only ${key} may be closed here (A11-74).`);
}

function refusalOfTeammate(body: string, key: string, keywords: Keywords): CloseReport | null {
  const strays = closingMentionsIn(body, keywords).filter(({ names }) => names.some((name) => isTeammate(name, key)));
  if (strays.length === 0) return null;
  const foreign = strays[0].names.filter((name) => isTeammate(name, key));
  return refuse(`CLOSES: REFUSED -- line \`${strays[0].line}\` reads as a closing word followed by ${foreign.join(", ")}, which is not ${key}. The tracker completes the ticket a closing word names `
    + `when the pull request merges, wherever in the body it is, a code span or a quoted example included, so only ${key} may follow one. If it is not a ticket's key, say it in other words (A11-178).`);
}

function verdictOfNamedTicket(body: string, key: string, keywords: Keywords): CloseReport {
  const { closing, nonClosing } = keywords;
  const closes = referencesIn(body, keywords).filter(({ verb }) => verb === closing);
  if (closes.some(({ names }) => names.includes(key))) return verdictOfCloses(body, key, keywords);
  return refusalOfQuotedClose(body, key, keywords) ?? verdictOfLinks(body, key, keywords)
    ?? refuse(`CLOSES: MISSING -- the body names no ticket: write \`${closing} ${key}\` when this pull request completes it, or \`${nonClosing} ${key}\` with a `
      + `\`Partial:\` line when it does not (A11-74, A11-92).`);
}

function verdictOfCloses(body: string, key: string, keywords: Keywords): CloseReport {
  const partial = partialOf(body);
  if (partial !== null) {
    return refuse(`CLOSES: REFUSED -- \`${keywords.closing} ${key}\` completes the ticket when the pull request merges, but the body also has a \`Partial:\` line. `
      + `Drop the line if this pull request completes ${key}, or write \`${keywords.nonClosing} ${key}\` if it does not (A11-92).`);
  }
  return { ok: true, lines: [`CLOSES: ${key} -- \`${keywords.closing}\` completes it when the pull request merges`] };
}

function refusalOfQuotedClose(body: string, key: string, keywords: Keywords): CloseReport | null {
  const partial = partialOf(body);
  const quoted = partial === null ? undefined : closingMentionsIn(body, keywords).find(({ names }) => names.some((name) => isSameKey(name, key)));
  if (quoted === undefined) return null;
  return refuse(`CLOSES: REFUSED -- the body has a \`Partial:\` line, but line \`${quoted.line}\` reads as a closing word followed by ${key}. The tracker completes the ticket when the pull request `
    + `merges if it finds one anywhere in the body, a code span or a quoted example included, whatever the rest of the body declares. Drop the example, or describe it in words, such as `
    + `"the closing keyword followed by the key"; spelling the word another way is not the fix (A11-178).`);
}

function verdictOfLinks(body: string, key: string, keywords: Keywords): CloseReport | null {
  const { closing, nonClosing } = keywords;
  const references = referencesIn(body, keywords);
  if (references.every(({ names }) => !names.includes(key))) return null;
  const partial = partialOf(body);
  if (partial === null) {
    return refuse(`CLOSES: REFUSED -- \`${nonClosing} ${key}\` links the ticket and does not complete it, and the body has no \`Partial:\` line. Write \`${closing} ${key}\` `
      + `if this pull request completes ${key}, or add \`Partial: <what remains>\` if it does not (A11-92).`);
  }
  const closes = references.filter(({ verb }) => verb === closing);
  return { ok: true, lines: [`CLOSES: ${key} -- \`${nonClosing}\` links it and does not complete it: the pull request is partial, and ${partial} remains${declaredNoRow(closes, closing)}`] };
}

/**
 * The clause of an ok report that says a body's `Closes: none` line declares no row, or nothing when it has none. PURE.
 * @param closes the body's closing lines
 * @param closing the tracker's closing word
 */
const declaredNoRow = (closes: readonly Pick<LineReference, "first">[], closing: string): string => (closes.some(({ first }) => isNone(first)) ? `; \`${closing}: none\` declares no row` : "");

/**
 * Whether the first word of a closing line is the row grammar's `none`. PURE.
 * @param word the first word of the line
 */
const isNone = (word: string): boolean => word.toLowerCase() === "none";

/**
 * The refusal of a body's `Closes: none — <reason>` line, or null when the body has none or it sits as it should: the code host's row declaration, which a partial pull request
 * writes beside `Refs <KEY>` and a real `Partial:` line. A line with no reason, one beside `Closes <KEY>`, and one on a body that is not the ticket's partial are refused. PURE.
 * @param body the pull request's body
 * @param key the ticket's key
 * @param keywords the tracker's two words
 * @returns the refusal, or null
 */
function refusalOfNoneLine(body: string, key: string, keywords: Keywords): CloseReport | null {
  const references = referencesIn(body, keywords);
  const closes = references.filter(({ verb }) => verb === keywords.closing);
  const noneLines = closes.filter(({ first }) => isNone(first));
  if (noneLines.length === 0) return null;
  if (noneLines.some(({ reason }) => reason === "")) return refuse(`CLOSES: REFUSED -- \`${keywords.closing}: none\` has no reason. Write \`${keywords.closing}: none — step <N> of <M> of ${key}; <what closes it>\` (HEY-185).`);
  if (closes.some(({ names }) => names.includes(key))) return refuse(bothNoneAndClosesText(key, keywords));
  const isLinksTicket = references.some(({ verb, names }) => verb === keywords.nonClosing && names.includes(key));
  return isLinksTicket && partialWordsOf(body) !== undefined ? null : refuse(noneOnNonPartialText(key, keywords));
}

/**
 * The refusal of a body that says both that it closes nothing and that it completes the ticket. PURE.
 * @param key the ticket's key
 * @param keywords the tracker's two words
 */
const bothNoneAndClosesText = (key: string, keywords: Keywords): string => `CLOSES: REFUSED -- the body has \`${keywords.closing}: none\` and also \`${keywords.closing} ${key}\`: it says both that the pull request closes nothing and that it completes ${key}. `
  + `Keep \`${keywords.closing} ${key}\` alone if it completes the ticket, or \`${keywords.nonClosing} ${key}\`, a \`Partial:\` line and \`${keywords.closing}: none — <reason>\` if it does not (HEY-185).`;

/**
 * The refusal of a `Closes: none` line on a body that is not the ticket's partial pull request. PURE.
 * @param key the ticket's key
 * @param keywords the tracker's two words
 */
const noneOnNonPartialText = (key: string, keywords: Keywords): string => `CLOSES: REFUSED -- \`${keywords.closing}: none\` is the declaration of a partial pull request, and this body is not one of ${key}'s: name ${key} with \`${keywords.nonClosing} ${key}\` and a \`Partial: step <N> of <M> …\` line, `
  + `with \`${keywords.closing}: none — step <N> of <M> of ${key}; <what closes it>\` beside them. When this pull request completes the ticket, write \`${keywords.closing} ${key}\` and no \`${keywords.closing}: none\` line (HEY-185, A11-74, A11-92).`;

/**
 * Every closing word of the tracker followed by ticket keys, ANYWHERE in `body` : any case, on word boundaries, with an optional colon or markdown between, and a list of keys as the tracker reads it
 * (`Fixes ENG-123, DES-5 and ENG-256`). It reads a code span, a fence and a quoted example as it reads prose, because the tracker's integration does. `referencesIn` reads only the lines a worker writes the ticket on; this reads what the tracker acts on. PURE.
 * @param body the pull request's body
 * @param keywords the tracker's two words
 */
export function closingMentionsIn(body: string, keywords: Keywords): ClosingMention[] {
  const words = closingWordsOf(keywords).map(escapeRegExp).join("|");
  const list = String.raw`${KEY_IN_TEXT}(?:[ \t]*(?:,|&|\band\b)[ \t]*(?:\band\b[ \t]*)?${KEY_IN_TEXT})*`;
  const mention = new RegExp(String.raw`\b(?:${words})\b[ \t:*_\`'"(\[]*(${list})`, "gi");
  return body.matchAll(mention).map(({ 0: found, 1: named, index = 0 }) => ({
    line: lineAt(body, index + found.length - 1).trim(), names: named.matchAll(new RegExp(KEY_IN_TEXT, "g")).map(([name]) => name).toArray(),
  })).toArray();
}

/**
 * The line of `text` that holds the character at `at`. PURE.
 * @param text the text to search
 * @param at the index of a character in it
 */
function lineAt(text: string, at: number): string {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const end = text.indexOf("\n", at);
  return text.slice(start, end === -1 ? undefined : end);
}

/** A body's `Blocked-by:` line, at the start of a line, with or without a list marker or bold around its label: the ticket keys it names follow. */
const BLOCKED_BY_LINE = /^[ \t]*(?:[-*>][ \t]+)?(?:\*\*|__)?Blocked-by:(?:\*\*|__)?[ \t]*(\S.*)$/gim;

/**
 * The ticket that owns a red check a run cannot mend, or null when none is named: the first ticket other than the run's own (`key`) that the pull request's `Blocked-by:` line names, else the first
 * key of the run's team that the check's own error lines name (its refusal text: `A11-127 retires this check`). A key of another team in a log is not read, since `UTF-8` and `SHA-256` are written
 * the same way. PURE.
 * @param key the run's own ticket key
 * @param body the pull request's body
 * @param errorLines the check's error lines
 */
export function ownerOfRed(key: string, body: string, errorLines: readonly string[]): string | null {
  const blocker = blockedByIn(body).find((name) => !isSameKey(name, key));
  if (blocker !== undefined) return blocker;
  const named = errorLines.flatMap((line) => line.matchAll(new RegExp(KEY_IN_TEXT, "g")).map(([name]) => name).toArray());
  return named.find((name) => isTeammate(name, key)) ?? null;
}

/**
 * The ticket keys a body's `Blocked-by:` lines name, in the order written, each once: `Blocked-by: A11-127, A11-130`. A word that is not a ticket's key is not one. PURE.
 * @param body the pull request's body
 */
export function blockedByIn(body: string): string[] {
  const words = body.matchAll(BLOCKED_BY_LINE).flatMap(([, rest]) => rest.split(/[\s,;]+/).filter((word) => word !== "")).toArray();
  return new Set(words.map((word) => REFERENCED.exec(word)?.[1]).filter((name): name is string => name !== undefined && isTicketKey(name))).values().toArray();
}
