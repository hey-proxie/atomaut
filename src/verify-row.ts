// @ts-check
/** This file reaches no network: every read and write arrives as an argument, so the tests reach none. */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import { BACKLOG_LABEL, LANE_PREFIX, OUT_OF_RELEASE_LABEL } from "./project/project-vocabulary.ts";
import { doneWhenItems, liveCheckItems, unfinishableItems } from "./specs/unsplit-done-when.ts";
import type { LiveCheckItem, UnfinishableItem } from "./specs/unsplit-done-when.types.ts";

/** An item a verify row takes: a `future-time` item or a `live-check` one. */
export type ReadingItem = LiveCheckItem | (UnfinishableItem & { kind: "future-time"; });
/** An item that reads like a reading but is not one a verify row can take: a seat's act or another row's outcome. */
export type DeclinedItem = { text: string; kind: "seat-act" | "row-outcome"; evidence: string; };

/** An item the build's `Closes: none` reason left: a cited Done-when item, or the reason itself. `evidence` is empty: nothing classified it. */
export type LeftoverItem = { text: string; kind: "leftover"; evidence: string; rows: number[]; };

export type BuildRow = { number: number; title: string; body: string; labels: string[]; milestone: string | null; parent: number | null; };
export type VerifyPlan = {
  title: string; body: string; labels: string[]; milestone: string | null; parent: number | null;
  /** The build the row waits on; `null` for a leftover row, whose build closed with the act that filed it. */
  blockedBy: number | null;
  /** `null` when no item names a time this could place: a leftover row is then readable at once. A reading row always has one. */
  notBefore: string | null;
  /** The first item; `items` is every one the row carries. */
  item: ReadingItem | LeftoverItem; items: (ReadingItem | LeftoverItem)[];
};
export type VerifyEffects = {
  /** The verify row already filed for this build, `null` when the search ANSWERED none; throws when it could not be read. */
  findExisting: (build: BuildRow) => number | null;
  create: (plan: VerifyPlan) => number;
  blockBy: (child: number, build: number) => void;
  addSubIssue: (child: number, parent: number) => void;
  /** `null` when boarded, else why not. */
  board: (child: number) => string | null;
};
export type VerifyOutcome =
  | { kind: "none"; declined?: DeclinedItem[] }
  | { kind: "already"; number: number }
  | { kind: "filed"; number: number; plan: VerifyPlan; problems: string[]; declined?: DeclinedItem[] }
  | { kind: "failed"; reason: string };

const MS = { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 604_800_000, month: 30 * 86_400_000 } as const;
const WORD_COUNT: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const STAMP = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z");
const DAYS_IN_WEEK = 7;
const FALLBACK_WAIT_MS = MS.day;

/**
 * The marker that makes a second merge of the same build find the first one's verify row.
 * @param build the build row's number
 */
export const verifyMarker = (build: number) => `<!-- verify-row: build #${build} -->`;
export const verifyTitle = (build: BuildRow) => `Verify ${build.title}`;

/**
 * A build's Done-when alone: the items are read as if no wait were already data, because on a build row a `Not-before:` gates its START, not this reading.
 * @param body the build row's body
 */
const doneWhenAlone = (body: string) => `## Done-when\n\n${doneWhenItems(body).map((item) => `- ${item}`).join("\n")}\n`;

/**
 * THE WHOLE ACT for one closed build row: plan, then file and link. A row whose Done-when needs a live reading can neither close on merge, which loses the reading, nor stay open, which holds an engineer's claim. So the build closes and this files the reading as a row of its own.
 * @param build the closed build row
 * @param ctx the pull request that merged the build, and when
 * @param ctx.pr the pull request's reference
 * @param ctx.mergedAt when the build merged
 * @param effects the reads and writes the act makes
 */
export function fileVerifyRow(build: BuildRow, ctx: { pr: string; mergedAt: string; }, effects: VerifyEffects): VerifyOutcome {
  const plan = planVerifyRow(build, ctx);
  const declined = declinedItems(build.body, new Date(ctx.mergedAt));
  const said = declined.length > 0 ? { declined } : {};
  if (!plan) return { kind: "none", ...said };
  return filePlan({ build, plan, effects, said });
}

/**
 * The plan filed and linked, for either kind of verify row: look for the first filing, file, then link. A link that fails is REPORTED beside the row (it exists and is findable). A search that cannot be read files nothing, since a duplicate is harder to undo than a retry.
 * @param options the closed build row, the verify row to file, the reads and writes the act makes, and the declined items
 * @param options.build the closed build row
 * @param options.plan the verify row to file
 * @param options.effects the reads and writes the act makes
 * @param options.said the declined items to report with the outcome, if any
 * @param options.said.declined the items that read like a reading and cannot take one
 */
function filePlan({ build, plan, effects, said }: { build: BuildRow; plan: VerifyPlan; effects: VerifyEffects; said: { declined?: DeclinedItem[] }; }): VerifyOutcome {
  const search = findExistingOrFailure({ build, effects });
  if ("kind" in search) return search;
  if (search.existing !== null) return { kind: "already", number: search.existing };
  const created = createOrFailure({ plan, effects });
  if ("kind" in created) return created;
  return { kind: "filed", number: created.child, plan, problems: linkProblems({ child: created.child, plan, effects }), ...said };
}

function findExistingOrFailure({ build, effects }: { build: BuildRow; effects: VerifyEffects; }): { existing: number | null } | { kind: "failed"; reason: string } {
  try {
    return { existing: effects.findExisting(build) };
  } catch (cause) {
    return { kind: "failed", reason: `could not check whether #${build.number} already has a verify row, so none was filed (${cause instanceof Error ? cause.message : cause})` };
  }
}

function createOrFailure({ plan, effects }: { plan: VerifyPlan; effects: VerifyEffects; }): { child: number } | { kind: "failed"; reason: string } {
  try {
    return { child: effects.create(plan) };
  } catch (cause) {
    return { kind: "failed", reason: `creating the verify row failed (${cause instanceof Error ? cause.message : cause})` };
  }
}

function linkProblems({ child, plan, effects }: { child: number; plan: VerifyPlan; effects: VerifyEffects; }): string[] {
  const problems: string[] = [];
  if (plan.blockedBy !== null) attempt(problems, "blocked-by edge", () => effects.blockBy(child, plan.blockedBy as number));
  if (plan.parent !== null) attempt(problems, `sub-issue of #${plan.parent}`, () => effects.addSubIssue(child, plan.parent as number));
  attempt(problems, "board", () => effects.board(child));
  return problems;
}

function attempt(problems: string[], what: string, step: () => string | null | void): void {
  try {
    const refused = step();
    if (typeof refused === "string") problems.push(`${what}: ${refused}`);
  } catch (cause) {
    problems.push(`${what}: ${cause instanceof Error ? cause.message : cause}`);
  }
}

/**
 * The verify row a build would file, `null` when its Done-when names no live reading. PURE: the control for "a row with no live reading files nothing". One row carries every reading, so it is not readable before the latest of their waits. It is a sub-issue of the build's epic, so the epic counts the build done only when the verify row closes. It is filed `backlog`, because boarding refuses a row with no Region. No fixed-measurement script lines are written before their grammar exists, and only the sub-issue link is copied, since nothing in this repository reads the Roadmap field.
 * @param build the closed build row
 * @param ctx the pull request that merged the build, when, and the clock the reading is judged at
 * @param ctx.pr the pull request's reference
 * @param ctx.mergedAt when the build merged
 * @param ctx.now the instant the items are read at, the merge's by default
 */
export function planVerifyRow(build: BuildRow, { pr, mergedAt, now = new Date(mergedAt) }: { pr: string; mergedAt: string; now?: Date; }): VerifyPlan | null {
  const items = liveReadingItems(build.body, now, build.number);
  const [item] = items;
  if (!item) return null;
  const waits = items.map((reading) => ({ reading, ...notBeforeFor(reading, mergedAt) }));
  const latest = waits.reduce((last, wait) => (Date.parse(wait.stamp) > Date.parse(last.stamp) ? wait : last));
  const stamp = latest.stamp;
  const carried = build.labels.filter((label) => label.startsWith(LANE_PREFIX) || label === OUT_OF_RELEASE_LABEL);
  return { title: verifyTitle(build), body: verifyBody(build, { items, notBefore: stamp, unplaced: latest.placed ? null : latest.reading, pr }), labels: [BACKLOG_LABEL, ...carried],
    milestone: build.milestone, blockedBy: build.number, parent: build.parent, notBefore: stamp, item, items };
}

/**
 * The Done-when items of a build row a verify row takes (`future-time` and `live-check`), in the order the row wrote them. `self` is the build's own number. A seat's act or another row's outcome is not a reading: a verify row filed for it would be unfinishable by an engineer all over again.
 * @param body the build row's body
 * @param now the instant the waits are read at
 * @param self the build's own number, when known
 */
export function liveReadingItems(body: string, now: Date, self?: number): ReadingItem[] {
  const alone = doneWhenAlone(body);
  const future = unfinishableItems(alone, { now }).flatMap((item): ReadingItem[] => (item.kind === "future-time" ? [{ ...item, kind: "future-time" }] : []));
  const live = liveCheckItems(alone, { now, self });
  const order = doneWhenItems(alone);
  return [...future, ...live].sort((a, b) => order.indexOf(a.text) - order.indexOf(b.text));
}

/**
 * The `Not-before:` stamp for a reading, and whether it was PLACED from the item's own words or fell back to a day after the merge.
 * @param item the reading the stamp is for
 * @param mergedAt when the build merged
 */
export function notBeforeFor(item: ReadingItem | UnfinishableItem, mergedAt: string): { stamp: string; placed: boolean; } {
  const at = Date.parse(mergedAt);
  const found = placed(item.evidence, at);
  return found === null ? { stamp: STAMP(at + FALLBACK_WAIT_MS), placed: false } : { stamp: STAMP(found), placed: true };
}

/**
 * The instant a classified `future-time` phrase ends, from the merge: `null` when the phrase is one this cannot place.
 * @param evidence the phrase the classifier quoted from the item
 * @param mergedAt when the build merged, in milliseconds
 */
function placed(evidence: string, mergedAt: number): number | null {
  const iso = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::(\d{2}))?)?Z?$/.exec(evidence);
  if (iso) return Date.parse(`${iso[1]}T${iso[2] ?? "00:00"}:${iso[3] ?? "00"}Z`);
  const day = /^on day (\d+)$/i.exec(evidence);
  if (day) return mergedAt + Number(day[1]) * MS.day;
  if (/^(?:tomorrow|overnight)$/i.test(evidence)) return mergedAt + MS.day;
  const next = /^next (week|month|\w+day)$/i.exec(evidence);
  if (next) return /^(week|month)$/i.test(next[1]) ? mergedAt + (unitMs(next[1]) as number) : nextWeekday(mergedAt, next[1]);
  return placedSpan(evidence, mergedAt);
}

function placedSpan(evidence: string, mergedAt: number): number | null {
  const span = /^(?:(?:in|after|within)\s+(\w+)\s+(\w+)|(\w+)\s+(\w+)\s+(?:later|after|from now))$/i.exec(evidence);
  if (!span) return null;
  const [count, unit] = span[1] ? [span[1], span[2]] : [span[3], span[4]];
  const wait = countOf(count) * (unitMs(unit) ?? Number.NaN);
  return Number.isFinite(wait) && wait > 0 ? mergedAt + wait : null;
}

function unitMs(unit: string): number | undefined { return MS[unit.replace(/s$/, "").toLowerCase() as keyof typeof MS]; }

function countOf(word: string): number { return WORD_COUNT[word.toLowerCase()] ?? Number(word); }

function nextWeekday(from: number, name: string): number {
  const date = new Date(from);
  const ahead = ((WEEKDAYS.indexOf(name.toLowerCase()) - date.getUTCDay() + DAYS_IN_WEEK) % DAYS_IN_WEEK) || DAYS_IN_WEEK;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) + ahead * MS.day;
}

function verifyBody(build: BuildRow, { items, notBefore, unplaced, pr }: { items: ReadingItem[]; notBefore: string; unplaced: ReadingItem | null; pr: string; }): string {
  const fallback = unplaced === null ? "" : `\nThe item names no time this could place (\`${unplaced.evidence}\`), so \`Not-before:\` is a day after the merge: \`product-manager\` adjusts it.\n`;
  return `## What it is\n\nThe live reading of #${build.number} (\`${build.title}\`), taken separately because the build closed on its merge (${pr}). `
    + `Filed by the pipeline the moment it closed (#4641): the build is done for the epic only when this row passes.\n${fallback}\n`
    + `## Done-when\n\n${items.map((item, i) => `${i + 1}. ${item.text}`).join("\n")}\n\nNot-before: ${notBefore}\nVerifies: #${build.number}\n\n${verifyMarker(build.number)}\n`;
}

/**
 * The items that read like a reading and are not one a verify row can take, so the close can say why it filed none for them.
 * @param body the build row's body
 * @param now the instant the items are read at
 */
export function declinedItems(body: string, now: Date): DeclinedItem[] {
  return unfinishableItems(doneWhenAlone(body), { now }).flatMap((item) => (item.kind === "seat-act" || item.kind === "row-outcome"
    ? [{ text: item.text, kind: item.kind, evidence: item.evidence }] : []));
}

const CITED_DONE_WHEN = /done-when(?:\s+items?)?\s+(\d+(?:\s*(?:,|and|&)\s*\d+)*)/gi;

/**
 * THE WHOLE ACT for a build closed from its own `Closes: none`: plan what it left, then file and link.
 * @param build the closed build row
 * @param ctx the pull request, when it merged, and the reason its `Closes: none` gave
 * @param ctx.pr the pull request's reference
 * @param ctx.mergedAt when the build merged
 * @param ctx.reason the reason its `Closes: none` gave
 * @param effects the reads and writes the act makes
 */
export function fileLeftoverVerifyRow(build: BuildRow, ctx: { pr: string; mergedAt: string; reason: string; }, effects: VerifyEffects): VerifyOutcome {
  return filePlan({ build, plan: planLeftoverVerifyRow(build, ctx), effects, said: {} });
}

/**
 * The verify row a build's own `Closes: none` files for what it left. PURE. Blocked by nothing (the build is closed by the act that files this), `Not-before:` only when an
 * item names a time `notBeforeFor` could place from the merge (a fallback "a day on" is a guess, and a leftover row has no reading to wait for), the same marker as a reading row
 * so a second merge of the same build finds it.
 * @param build the closed build row
 * @param ctx the pull request, when it merged, and the reason its `Closes: none` gave
 * @param ctx.pr the pull request's reference
 * @param ctx.mergedAt when the build merged
 * @param ctx.reason the reason its `Closes: none` gave
 */
export function planLeftoverVerifyRow(build: BuildRow, { pr, mergedAt, reason }: { pr: string; mergedAt: string; reason: string; }): VerifyPlan {
  const texts = leftoverItems(build, reason);
  const items: LeftoverItem[] = texts.map((text) => ({ text, kind: "leftover", evidence: "", rows: [] }));
  const now = new Date(mergedAt);
  const stamps = texts.flatMap((text) => unfinishableItems(`## Done-when\n\n- ${text.replace(/\s*\n\s*/g, " ")}\n`, { now })
    .flatMap((item) => (item.kind === "future-time" ? [notBeforeFor(item, mergedAt)] : []))
    .flatMap((wait) => (wait.placed ? [wait.stamp] : [])));
  const notBefore = stamps.length === 0 ? null : stamps.reduce((last, stamp) => (Date.parse(stamp) > Date.parse(last) ? stamp : last));
  const carried = build.labels.filter((label) => label.startsWith(LANE_PREFIX) || label === OUT_OF_RELEASE_LABEL);
  return { title: verifyTitle(build), body: leftoverBody(build, { items: texts, notBefore, reason, pr }), labels: [BACKLOG_LABEL, ...carried],
    milestone: build.milestone, blockedBy: null, parent: build.parent, notBefore, item: items[0], items };
}

/**
 * The items a `Closes: none -- <reason>` left. The build's own Done-when items the reason cites by number (`Done-when 2`, `Done-when items 2 and 3`), in the row's order, when
 * EVERY cited number is one of its items; otherwise the reason itself, verbatim: a number the row has no item for is "could not place", and a verify row built on a guess about
 * which item was meant would be a worse record than the author's own sentence. The whole reason is used when no item is cited, since a sentence like "tell a11ign#4623 the fix is in force" is neither kind of live reading the classifier takes.
 * @param build the closed build row
 * @param reason the reason its `Closes: none` gave
 */
export function leftoverItems(build: BuildRow, reason: string): string[] {
  const own = doneWhenItems(build.body);
  const cited = [...new Set([...reason.matchAll(CITED_DONE_WHEN)].flatMap((match) => [...match[1].matchAll(/\d+/g)].map((n) => Number(n[0]))))].sort((a, b) => a - b);
  const texts = cited.map((n) => own[n - 1]);
  return cited.length > 0 && texts.every((text) => typeof text === "string") ? texts : [reason];
}

function leftoverBody(build: BuildRow, { items, notBefore, reason, pr }: { items: string[]; notBefore: string | null; reason: string; pr: string; }): string {
  const wait = notBefore === null ? "" : `Not-before: ${notBefore}\n`;
  return `## What it is\n\nWhat #${build.number} (\`${build.title}\`) left after its merge (${pr}). The pull request declared \`Closes: none\` naming the row as its own, so the build `
    + `closed with the merge and the pipeline filed what remained here (agent-org#750). Its reason, as written:\n\n> ${reason.replace(/\n/g, "\n> ")}\n\n`
    + `## Done-when\n\n${items.map((item, i) => `${i + 1}. ${item}`).join("\n")}\n\n${wait}Verifies: #${build.number}\n\n${verifyMarker(build.number)}\n`;
}
