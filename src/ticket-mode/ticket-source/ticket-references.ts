// @ts-check
/**
 * What a pull request body declares of its ticket, and the `closes` report on it. The lines that name tickets are read by `ticket-references/reference-lines.ts`, a `Partial:` line by `ticket-references/partial-line.ts`.
 *
 * This file is a leaf on purpose: it must import nothing from `pr-open-ticket.ts` or the acceptance module. Those two import the grammar from here, so a second import back would form a cycle.
 */
import type { Keywords } from "../../plugins/contracts/tracker-records.types.ts";
import type { CloseReport, Declaration, LineReference } from "./ticket-references.types.ts";
import { doesSayNothingRemain, partialOf,partialWordsOf } from "./ticket-references/partial-line.ts";
import { closingMentionsIn, isSameKey, isTeammate,isTicketKey, REFERENCED, referencesIn } from "./ticket-references/reference-lines.ts";

/** How many characters of a `Partial:` line a refusal quotes. */
const SHOWN_WORDS = 60;
const cutAt = (text: string, length: number): string => text.length > length ? `${text.slice(0, length)}...` : text;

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

export const refuse = (line: string): CloseReport => ({ ok: false, lines: [line] });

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
