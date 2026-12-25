// @ts-check
/**
 * This file is pure: it makes no network call and runs no `gh`, and the clock and the label list arrive as arguments.
 */
import { parseWaits, namedDoneWhens } from "../holds/wait-condition.ts";
import { notBeforeDate } from "../holds/waiting-condition.ts";
import { ANSWER_PREFIX, NEEDS_CHAIRMAN_LABEL } from "../project/project-vocabulary.ts";
import type { AlreadyDataInput, FilingOptions, LiveCheckItem, LiveCheckOptions, UnfinishableItem } from "./unsplit-done-when.types.ts";

const DONE_WHEN_HEADING = /^[ \t]*#{1,6}[ \t]*done[- ]when\b/i;
const ANY_HEADING = /^[ \t]*#{1,6}[ \t]/;
const ITEM_START = /^ {0,3}(?:\d+[.)]|[-*+])[ \t]+/;
const FENCE = /^[ \t]*(```|~~~)/;
const ISO_INSTANT = /(?<!\w)(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(?::\d{2})?Z?)?(?!\w)/g;
const DEADLINE_BEFORE_DATE = /\b(?:before|by|within|no later than)\s+$/i;
const ROW_REFERENCE = String.raw`(?:(?:the\s+)?(?:row|pr|pull request|issue)\s+)?(?:[\w.-]+/[\w.-]+)?#(\d+)`;
const COUNT = String.raw`(?:a|an|one|two|three|four|five|six|seven|\d+)`;
const UNIT = "(?:minute|hour|day|week|month)s?";

const RELATIVE_TIME: readonly RegExp[] = [
  /\bon day \d+\b/i,
  /\b(?:tomorrow|overnight)\b/i,
  /\bnext (?:week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i,
  new RegExp(String.raw`\b(?:in|after|within)\s+${COUNT}\s+${UNIT}\b`, "i"),
  new RegExp(String.raw`\b${COUNT}\s+${UNIT}\s+(?:later|after|from now)\b`, "i"),
];

const SEAT = String.raw`(?:the\s+)?(?:product-manager|ceo|orchestrator|chairman)`;
const MODAL = String.raw`(?:(?:also|then|must|will|has|have|can|may|should|first|explicitly)\s+)*`;
const ACT = "(?:approves?|approved|signs? off|signed off|rules?|ruled|confirms?|confirmed|accepts?|accepted|replies|replied|answers?|answered|posts?|posted|reads?|read|"
  + "reviews?|reviewed|decides?|decided|lifts?|lifted|releases?|released|reports?|reported|declares?|declared|greenlights?|says?|said|agrees?|agreed|verif(?:y|ies|ied)|"
  + "checks?|checked|disposes?|disposed|runs?|ran|merges?|merged|publishes?|published)";
const SEAT_NOUN = "(?:approval|ruling|sign-off|confirmation|answer|reply|verdict|decision|reading|go-ahead)";

const SEAT_ACT: readonly RegExp[] = [
  new RegExp(String.raw`\b${SEAT}\s+${MODAL}${ACT}\b`, "i"),
  new RegExp(String.raw`\b${ACT}\s+by\s+${SEAT}\b`, "i"),
  new RegExp(String.raw`\b${SEAT}(?:'s|\u2019s)\s+${SEAT_NOUN}\b`, "i"),
  new RegExp(String.raw`\b${SEAT_NOUN}\s+(?:from|of|by)\s+${SEAT}\b`, "i"),
];

const ROW_OUTCOME_VERB = "(?:merges|merged|closes|closed|lands|landed|ships|shipped|finishes|finished|completes|completed|publishes|published|is done|is merged|is closed|is published|"
  + "has merged|has closed|has landed|is finished|is complete)";
const ROW_OUTCOME: readonly RegExp[] = [
  new RegExp(String.raw`\b(?:once|after|when|until|following)\s+${ROW_REFERENCE}\s+${ROW_OUTCOME_VERB}\b`, "i"),
  new RegExp(String.raw`\b(?:waits?|waiting|blocked|depends?|dependent)\s+(?:for|on|by|upon)\s+${ROW_REFERENCE}\b`, "i"),
  new RegExp(String.raw`(?<![\w/])${ROW_REFERENCE}(?:'s|\u2019s)\s+(?:merge|close|landing|outcome|reading|verdict|completion)\b`, "i"),
];

const WITHIN = String.raw`(?:[^.]|\.(?=\d))*?`;
const ROW_QUOTED_ON = String.raw`(?:on|in|to)\s+(?:the\s+)?(?:row\s+|issue\s+)?(?:[\w.-]+/[\w.-]+)?#(\d+)`;
/**
 * Each pattern is narrow on purpose: a false positive files a row nobody can finish, and a false negative is caught by the reopen rule, which closes a build that has no live quote.
 * A bare `live` or `quoted` is not enough, and `live reading` alone is not a pattern, because a build row that describes its verify row would file one for the sentence.
 */
const LIVE_CHECK: readonly RegExp[] = [
  new RegExp(String.raw`\bquot(?:e|es|ed|ing)\b${WITHIN}\b${ROW_QUOTED_ON}`, "i"),
  new RegExp(String.raw`\b(?:switch|flag|toggle|setting|gate)\b${WITHIN}\b(?:reads?|reported|shows?|showing|reading)\s+(?:as\s+)?(?:on|live|enabled)\b`, "i"),
  /\b(?:is|are|goes|went|is now|are now)\s+live\b/i,
  /\b(?:after|following|post)[- ](?:the\s+|this\s+)?(?:merge|deploy|deployment|release|rollout)\b/i,
  /\bpublished\s+(?:version|release|package|build)\b/i,
  new RegExp(String.raw`\b(?:version|release|package)\b${WITHIN}\b(?:is|are|was)\s+(?:published|released|live)\b`, "i"),
  /\bin production\b/i,
];
/** What an item QUOTES or names in code is a reference to a reading, not the ask: `a test whose Done-when reads "quoted on #4627"` is not itself a live check. */
const QUOTED_SPAN = /"[^"]*"|\u{201C}[^\u{201D}]*\u{201D}|`[^`]*`/gu;

const RAN = "(?:run|runs|ran|re-?runs?|execut(?:e|es|ed)|appl(?:y|ies|ied)|invok(?:e|es|ed))";
const TOLD = "(?:told|tell|tells|notif(?:y|ies|ied)|inform(?:s|ed)?|messag(?:e|es|ed)|ping(?:s|ed)?|comment(?:s|ed)?|post(?:s|ed)?|report(?:s|ed)?|say|says|said|writ(?:e|es|ten)|wrote|noted?)";
const LIVE_SYSTEM = "(?:host|box|machine|server|store|system|tracker|fleet|database)";
const LIVE_PLACE = String.raw`(?:on|against|in)\s+(?:the\s+(?:agents?|production|live|real)\s+${LIVE_SYSTEM}|the\s+host|production)`;
const SINCE_RELEASE = String.raw`(?:after|once|when|following)\s+(?:the\s+)?(?:release|(?:it\s+is\s+|it's\s+|is\s+)?(?:installed|released|deployed|published))`;
const IN_FORCE = String.raw`(?:is|are|has been|have been)\s+(?:now\s+)?(?:in force|in effect|live|installed|released|deployed|shipped|landed)`;
const POST_MERGE_VERB = `(?:${RAN}|${TOLD})`;
/**
 * A post-merge act is an act verb and a place or moment that exists only once the change is merged, in one sentence. It is refused where a reading is not: a reading is something the system says, and an act is something somebody does to the live system or tells another row.
 * The anchors stay narrow, because a false positive refuses a row someone can finish: `merged` alone is no anchor, a bare `run` is no act, and a bare mention of the merge commit is left out, since a test's description of code names one.
 */
const POST_MERGE_ACT: readonly RegExp[] = [
  new RegExp(String.raw`\b${RAN}\b${WITHIN}\b${LIVE_PLACE}\b`, "i"),
  new RegExp(String.raw`\b${LIVE_PLACE}\b${WITHIN}\b${RAN}\b`, "i"),
  /\blive\s+(?:run|apply)\b/i,
  new RegExp(String.raw`\b${TOLD}\b${WITHIN}\bthat\b${WITHIN}\b${IN_FORCE}\b`, "i"),
  /\bwith\s+the\s+merge\s+commit\b/i,
  new RegExp(String.raw`\b${TOLD}\b${WITHIN}\b(?:naming|citing|quoting|giving)\s+the\s+merge\s+commit\b`, "i"),
  new RegExp(String.raw`\b${POST_MERGE_VERB}\b${WITHIN}\b${SINCE_RELEASE}\b`, "i"),
  new RegExp(String.raw`\b${SINCE_RELEASE}\b${WITHIN}\b${POST_MERGE_VERB}\b`, "i"),
];

/** An item that SAYS the act is another row's (`they are their own VERIFY row`, `is NOT this row's item`) describes a split already made and asks nothing of this row (measured: #476). Only that wording disowns an act: `on its row` or `to another row` names where the act is done, so it is not disowned. */
const DISOWNED = /\bverify row\b|\b(?:own|separate|follow-up|second)\s+row\b|\bnot\s+(?:this|the)\s+row's\b/i;
/** A verify row says what it follows (`Verifies: #N`, which `verify-row.ts` writes): the act in it IS the split, and its blocked-by edge is on the issue, not in the body. */
const VERIFIES_LINE = /^[ \t]*Verifies:[ \t]*(?:[\w.-]+\/[\w.-]+)?#\d+\b/m;

/**
 * The Done-when items that name a LIVE CHECK: a reading that exists only after the merge. An item that is `future-time`, `seat-act` or `row-outcome` is not returned
 * (the first is a reading already, the others are what a verify row cannot take). A live check is not refused, because a verify row takes a reading after the merge.
 * An item that also reads as a post-merge act is still returned here, so a row filed before that refusal existed is verified as it was.
 * @param body the row's body
 * @param options the reading's clock and the build's own number
 * @param options.now the time the reading is taken, to tell a later date from an earlier one
 * @param options.self the number of the build row, whose own quotes are not live readings
 */
export function liveCheckItems(body: string, { now = new Date(), self }: LiveCheckOptions = {}): LiveCheckItem[] {
  const items: LiveCheckItem[] = [];
  for (const text of doneWhenItems(body)) {
    const evidence = classify(text, now) === null ? liveCheckEvidence(text, self) : null;
    if (evidence !== null) items.push({ text, kind: "live-check", evidence, rows: [] });
  }
  return items;
}

/**
 * The phrase in an item that reads as a live check, or `null`. A record quoted on the build's own row is the engineer's completion, not a live reading, so it is skipped.
 * @param item the Done-when item
 * @param self the number of the build row, or undefined
 */
function liveCheckEvidence(item: string, self: number | undefined): string | null {
  const bare = item.replaceAll(QUOTED_SPAN, " ");
  for (const pattern of LIVE_CHECK) {
    const evidence = liveCheckPhrase(pattern, bare, self);
    if (evidence !== null) return evidence;
  }
  return null;
}

function liveCheckPhrase(pattern: RegExp, bare: string, self: number | undefined): string | null {
  const found = pattern.exec(bare);
  if (!found) return null;
  if (self !== undefined && found[1] !== undefined && Number(found[1]) === self) return null;
  return found[0];
}

/**
 * The kind of an item the row cannot finish through, or `null`: a time later than `now`, a seat's act, or another row's outcome. Each is a fact a worker would sit holding the claim for.
 * A wait already written as data on the row is not one of these, and a row, seat or date that is only cited is not one either.
 * @param item the Done-when item
 * @param now the filing clock
 */
function classify(item: string, now: Date): Omit<UnfinishableItem, "text"> | null {
  const instant = laterInstant(item, now);
  if (instant) return { kind: "future-time", evidence: instant, rows: [] };
  const relative = firstMatch(RELATIVE_TIME, item);
  if (relative) return { kind: "future-time", evidence: relative[0], rows: [] };
  const seat = firstMatch(SEAT_ACT, item);
  if (seat) return { kind: "seat-act", evidence: seat[0], rows: [] };
  const row = firstMatch(ROW_OUTCOME, item);
  if (row) return { kind: "row-outcome", evidence: row[0], rows: [Number(row[1])] };
  return null;
}

/**
 * The first instant in an item that is LATER than `now` and is not a deadline (`before`, `by`), as written; `null` when none. A date-only value is midnight UTC.
 * @param item the Done-when item
 * @param now the filing clock
 */
function laterInstant(item: string, now: Date): string | null {
  for (const match of item.matchAll(ISO_INSTANT)) {
    if (DEADLINE_BEFORE_DATE.test(item.slice(0, match.index))) continue;
    if (isAfter(match, now)) return match[0];
  }
  return null;
}

function isAfter(match: RegExpMatchArray, now: Date): boolean {
  const time = (match[2] ?? "T00:00").replace(/Z$/, "");
  const at = Date.parse(`${match[1]}${time.length === "THH:MM".length ? `${time}:00` : time}Z`);
  return Number.isFinite(at) && at > now.getTime();
}

function firstMatch(patterns: readonly RegExp[], item: string): RegExpExecArray | null {
  for (const pattern of patterns) {
    const found = pattern.exec(item);
    if (found) return found;
  }
  return null;
}

/**
 * The Done-when ITEMS of a body: a numbered or bulleted line with its wrapped continuations, else one item per paragraph. Fenced blocks are not items.
 * @param body the row's body
 */
export function doneWhenItems(body: string | null | undefined): string[] {
  return paragraphsOf(doneWhenSectionLines(body)).flatMap(paragraphItems);
}

function paragraphsOf(lines: string[]): string[][] {
  const paragraphs: string[][] = [];
  let paragraph: string[] = [];
  paragraphs.push(paragraph);
  for (const line of lines) {
    if (line.trim() === "") {
      paragraph = [];
      paragraphs.push(paragraph);
    } else paragraph.push(line);
  }
  return paragraphs;
}

function paragraphItems(paragraph: string[]): string[] {
  const items: string[] = [];
  for (const line of paragraph) {
    if (ITEM_START.test(line) || items.length === 0) items.push(line.replace(ITEM_START, "").trim());
    else items[items.length - 1] += ` ${line.trim()}`;
  }
  return items;
}

function doneWhenSectionLines(body: string | null | undefined): string[] {
  const lines: string[] = [];
  let isInSection = false;
  for (const line of unfencedLines(body)) {
    if (DONE_WHEN_HEADING.test(line)) isInSection = true;
    else if (ANY_HEADING.test(line)) isInSection = false;
    else if (isInSection) lines.push(line);
  }
  return lines;
}

// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a row with no body, which a default parameter does not take
function unfencedLines(body: string | null | undefined): string[] {
  const lines: string[] = [];
  let isFenced = false;
  const text = body || "";
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (FENCE.test(line)) isFenced = !isFenced;
    else if (!isFenced) lines.push(line);
  }
  return lines;
}

/**
 * THE REFUSAL, with the split offered: for each item, the exact second row's Done-when and the data it carries. `null` means proceed.
 * A Done-when item that no engineer can finish from claim to merge is a different row, so the filing refuses it and offers the split, because a row whose item cannot be finished is claimed and then held idle.
 * @param body the row's body
 * @param options the filing clock and what the row already declares
 * @param options.now the filing clock
 * @param options.declared the blocked-by edges and labels the filing was given
 */
export function unsplitDoneWhenRefusal(body: string, options: FilingOptions = {}): string | null {
  const items = unfinishableItems(body, options);
  if (items.length === 0) return null;
  const lines = items.map((item, i) => `  ${i + 1}. [${item.kind}: \`${item.evidence}\`] "${item.text}"\n`
    + `     SECOND ROW's Done-when: "${item.text}"\n     it carries: ${carriedData(item)}.`);
  return `row-file: REFUSING to file -- ${items.length} Done-when item(s) name something no engineer can finish from claim to merge (a future time, a seat's or the chairman's act, `
    + "another row's outcome, or an act that needs the merged result), so the row would be claimed and then held idle on it (READY MEANS FINISHABLE; worker-3870 sat on #3870, #4438 and #4441 were held 10.5 h):\n"
    + `${lines.join("\n")}\n`
    + "File each as its OWN row with that Done-when and the data above, and take the item out of THIS row's Done-when (or put the wait on THIS row as data: a `Not-before:`, a "
    + `\`Waiting-for:\`, a \`Waits-on-done-when:\`, a \`--blocked-by\` edge, an \`${ANSWER_PREFIX}<session>\` label). A row that only CITES a row, a seat or a date is not refused. Nothing was filed.`;
}

/**
 * What the SECOND row would carry for this item: the data that makes the wait the gate's.
 * @param item the unfinishable item
 */
function carriedData(item: UnfinishableItem): string {
  if (item.kind === "future-time") return notBeforeLine(item.evidence);
  if (item.kind === "seat-act") return `the owner label: \`${ANSWER_PREFIX}<session>\` for a seat's act (removing it IS the answer)`;
  if (item.kind === "post-merge-act") {
    return "`--blocked-by <the build row>` (and `Waits-on-done-when: <build>.<k>` when it has several done-whens): file the build row, with the code and without this item; "
      + "the verify row follows it, so the act is taken after the merge by the row that was filed to take it";
  }
  const [row] = item.rows;
  return `\`--blocked-by ${row}\` (and \`Waits-on-done-when: ${row}.<k>\` when #${row} has several done-whens), or a \`Waiting-for: closed|merged #${row}\` line`;
}

function notBeforeLine(evidence: string): string {
  const absolute = /^\d{4}-\d{2}-\d{2}/.test(evidence) ? evidence : "<YYYY-MM-DDTHH:MM:SSZ the wait ends>";
  const stamp = absolute.includes("T") || absolute.startsWith("<") ? absolute : `${absolute}T00:00:00Z`;
  return `a \`Not-before: ${stamp}\` line (seconds and the \`Z\` are required)`;
}

/**
 * Every Done-when item the row cannot finish through and does not already carry as data. `[]` is a row that is finishable as written.
 * @param body the row's body
 * @param options the filing clock and what the row already declares
 * @param options.now the filing clock
 * @param options.declared the blocked-by edges and labels the filing was given
 */
export function unfinishableItems(body: string, { now = new Date(), declared = {} }: FilingOptions = {}): UnfinishableItem[] {
  const items: UnfinishableItem[] = [];
  for (const text of doneWhenItems(body)) {
    const item = unfinishableItem(text, body, { now, declared });
    if (item) items.push(item);
  }
  return items;
}

function unfinishableItem(text: string, body: string, options: Required<FilingOptions>): UnfinishableItem | null {
  const act = postMergeActEvidence(text);
  const found = classify(text, options.now) ?? (act === null ? null : { kind: "post-merge-act" as const, evidence: act, rows: [] });
  return found && !isAlreadyData(found, { body, declared: options.declared }) ? { text, ...found } : null;
}

/**
 * The phrase that makes an item an act on the merged result, or `null`. What an item QUOTES in code is a reference, never the ask (as for a live check).
 * @param item the Done-when item
 */
function postMergeActEvidence(item: string): string | null {
  const bare = item.replaceAll(QUOTED_SPAN, " ");
  return DISOWNED.test(bare) ? null : firstMatch(POST_MERGE_ACT, bare)?.[0] ?? null;
}

/**
 * Is the wait this item names ALREADY DATA on the row, so the gate holds it and the engineer never does? The gate holds that wait, so the engineer does not have to.
 * A post-merge act that already follows something is this row, the verify row.
 * @param found the kind and evidence of the item
 * @param options the row's body and what it declares
 * @param options.body the row's body
 * @param options.declared the blocked-by edges and labels the filing was given
 */
function isAlreadyData(found: Omit<UnfinishableItem, "text">, { body, declared }: AlreadyDataInput): boolean {
  const readable = parseWaits(body).filter((wait) => wait.state !== "unreadable");
  if (found.kind === "future-time") return notBeforeDate(body) !== null || readable.length > 0;
  if (found.kind === "seat-act") {
    const labels = (declared.labels ?? []).map((label) => label.toLowerCase());
    return readable.length > 0 || labels.some((label) => label.startsWith(ANSWER_PREFIX) || label === NEEDS_CHAIRMAN_LABEL);
  }
  if (found.kind === "post-merge-act") return (declared.blockedBy ?? []).length > 0 || namedDoneWhens(body).length > 0 || readable.length > 0 || VERIFIES_LINE.test(body);
  const edges = new Set([...(declared.blockedBy ?? []), ...namedDoneWhens(body).map((named) => named.row)]);
  const waited = new Set(readable.flatMap((wait) => wait.text.matchAll(/#(\d+)/g).map((m) => Number(m[1])).toArray()));
  return found.rows.every((row) => edges.has(row) || waited.has(row));
}
