// @ts-check
/**
 * Whether an accepted project decision has already settled a run's question, before the run is parked for a person. By words alone, with no model.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { decisionsWithoutAutomatic } from "../auto-answers/entry.ts";
import { ESCALATION_ITEMS, escalationItem, escalationReason } from "../decisions/escalation.ts";
import { decisionsIn, isInLabels, readDecisions, verdictOf } from "./decisions.ts";
import { fileAddressOf, guidanceSourceOf } from "./git-source.ts";
import type { Decision, GuidanceSource, Unused } from "./guidance.types.ts";
import { wantedOf } from "./guidance-text.ts";
import { isSameQuestion, questionShare } from "./question-match.ts";
import type { Matches, Repeated, RepeatedAsk } from "./repeated-question.types.ts";

/** The one item of the escalation list a decision may answer: the person reserved that choice, and has made it. */
const ANSWERABLE_ITEM = "reserved";

/** A question a ticket's Decisions record, with the lines that continue it. */
const RECORDED_QUESTION = /\*\*Question:\*\*[ \t]*(.*(?:\n[ \t]+\S.*)*)/g;

/** What opens the part of a parked run's words that names the decisions it did not use. */
const NOT_USED = "\n\nProject decisions not used: ";

/**
 * The stop's words with the decisions not used named after them, for its card. PURE.
 * @param reason the stop's words
 * @param unused each file and why it was not used
 */
export function withUnused(reason: string, unused: readonly Unused[]): string {
  return `${reason}${NOT_USED}${unused.map(({ path, why }) => `\`${path}\` (${why})`).join("; ")}.`;
}

/**
 * What the accepted decisions of the run's repositories say to its question: the decision that answers it, the files that should have and cannot be relied on, or nothing.
 * @param asked the question, what it may be answered under, and where to read
 */
export async function decisionFor(asked: RepeatedAsk): Promise<Repeated> {
  const found = await Promise.all(wantedOf(asked).map(async (repository) => matchesIn(asked, repository)));
  const usable = found.flatMap((each) => each.usable);
  if (usable.length === 0) {
    const unused = found.flatMap((each) => each.unused);
    return unused.length === 0 ? { kind: "none" } : { kind: "unusable", unused };
  }
  if (new Set(usable.map(({ decision }) => verdictOf(decision))).size > 1) {
    return { kind: "unusable", unused: usable.map(({ decision }) => ({ path: decision.path, why: "it disagrees with another that matches" })) };
  }
  return { kind: "answered", match: usable.toSorted((first, second) => second.share - first.share)[0] };
}

/**
 * The decisions of one repository whose question is the asked one: those in force, and those that are not, with why. `asked` is the question, and `repository` the one read.
 */
async function matchesIn(asked: RepeatedAsk, repository: string): Promise<Matches> {
  const clone = asked.clones[repository];
  const source = await (asked.sourceOf ?? guidanceSourceOf)(clone, asked.log);
  if (source === null) return { usable: [], unused: [] };
  const matching = await matchingIn(source, asked);
  if (matching.length === 0) return { usable: [], unused: [] };
  const judged = await decisionsIn(source, asked);
  const hidden = await namedByUnreadable(source, matching);
  const inForce = matching.filter((decision) => judged.usable.some(({ path }) => path === decision.path) && isDecidable(decision.escalation) && !hidden.has(decision.path));
  const usable = await Promise.all(inForce.map(async (decision) => ({ decision, share: questionShare(decision.question, asked.question), url: await fileAddressOf(clone, source.ref, decision.path) })));
  return { usable, unused: matching.filter((decision) => !inForce.includes(decision)).map((decision) => ({ path: decision.path, why: hidden.get(decision.path) ?? whyNot(decision, judged.unused) })) };
}

/**
 * Whether a question under `escalation` may be answered by a decision: it names no item of the list, or `reserved`. PURE.
 * @param escalation the item the run stopped under, if any
 */
export function isDecidable(escalation: string | undefined): boolean {
  const item = escalationItem(escalation);
  return item === undefined || item.id === ANSWERABLE_ITEM;
}

/**
 * Every decision, in force or not, that asks the question for this work: its labels are the ticket's, and a path of its scope is one the ticket or the question names. Reads `source` for the `question`, with the ticket's text `about` and its `labels`.
 */
async function matchingIn(source: GuidanceSource, { question, about, labels }: RepeatedAsk): Promise<Decision[]> {
  const { read } = await readDecisions(source);
  const named = `${question}\n${about}`;
  return read.filter((decision) => isSameQuestion(decision.question, question) && isInLabels(decision, labels)
    && (decision.paths.length === 0 || decision.paths.some((path) => isNamed(named, path))));
}

/** Whether `text` names `path` or something under it, not merely its letters inside another word or path. PURE. */
function isNamed(text: string, path: string): boolean {
  const literal = path.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(String.raw`(?<![\w./-])${literal}(?![\w-])`).test(text);
}

/** Of the `matching` decisions, those that a file of `source` which cannot be read names, and so may replace, each with why. */
async function namedByUnreadable(source: GuidanceSource, matching: readonly Decision[]): Promise<ReadonlyMap<string, string>> {
  const { unreadable } = await readDecisions(source);
  const held = await Promise.all(unreadable.map(async ({ path }) => ({ path, text: await textOf(source, path) })));
  return new Map(matching.flatMap(({ id, path }) => {
    const naming = held.find(({ text }) => isNamed(text, id));
    return naming === undefined ? [] : [[path, `\`${naming.path}\` names it and cannot be read`]];
  }));
}

async function textOf(source: GuidanceSource, path: string): Promise<string> {
  const read = await attemptAsync(() => source.read(path));
  return read.ok ? read.value : "";
}

/**
 * Whether the ticket's own Decisions record this question with a person's answer: they rank above a project decision, so the run is not answered from one. PURE.
 * @param description the ticket's description
 * @param question the question the run asks
 */
export function hasTicketAnswer(description: string, question: string): boolean {
  const recorded = decisionsWithoutAutomatic(description) ?? "";
  return recorded.matchAll(RECORDED_QUESTION).some(([, asked]) => isSameQuestion(bareQuestion(asked.replaceAll(/\s+/g, " ")), question));
}

/**
 * The words of a run's stop as the question alone: without the escalation label the board heads it with, and without the note on decisions not used. PURE.
 * @param reason the stop's words
 */
export function bareQuestion(reason: string): string {
  const [said] = reason.split(NOT_USED, 1);
  const heads = [escalationReason(undefined, ""), ...ESCALATION_ITEMS.map(({ id }) => escalationReason(id, ""))];
  const head = heads.find((each) => said.startsWith(each.trimEnd()));
  return said.slice(head?.trimEnd().length ?? 0).trim();
}

/**
 * Why a matching decision is not used. PURE. `decision` is the match, and `unused` what was judged not to be relied on.
 */
function whyNot(decision: Decision, unused: readonly Unused[]): string {
  if (!isDecidable(decision.escalation)) return `it settled a \`${decision.escalation}\` question, which a person answers`;
  return unused.find(({ path }) => path === decision.path)?.why ?? "it is superseded";
}
