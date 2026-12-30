// @ts-check
/**
 * module: the past questions a person answered, as the replay's set is rebuilt from them (HEY-52) -- PURE: `scripts/evals/collect-auto-answers.ts` reads the tracker, the code host and the state directory, and these
 * decide what is a question, what answered it, and what the answerer would have read when it was asked. A case holds no answer to itself: every Decisions section stamped with the day it was asked or a later one is taken out.
 */
import { reviewVerdict } from "../../review/review-verdict.ts";
import { linesOf, sectionEnd, span } from "../decisions/ticket-decisions.ts";
import { isReviewerAuthor } from "../reviewer-port/reviewer-port.ts";
import { AUTOMATIC_WHO } from "./entry.ts";
import type { Asked, Bullet, DatedSection, OpenBullet, PastAnswer, PastPull, PlanOf, PostedAsk, PullEdit, QuestionAndAnswer, RecordedQuestion, SessionAnswer } from "./past-cases.types.ts";
import { compared, planDecisionIn } from "./review-gate.ts";
import { readVerdictForAnswer } from "./verdict.ts";

/** A `Decisions` heading of level 2 to 4: the groups are the hashes and what its brackets hold. */
const HEADING = /^(#{2,4})\s+decisions\b\s*(?:\((.*)\))?/i;

/** Who and which day a heading's brackets name: `<who>, <YYYY-MM-DD>`. */
const STAMP = /^(.*),\s*(\d{4}-\d\d-\d\d)\b/;

/** The label that opens a bullet of an entry. The groups are its name and what follows it on the line. */
const BULLET = /^\s*[-*+]\s+\*\*(Question|Answer|Decision):\*\*\s?(.*)$/;

/** What makes a later entry an answer to a reviewer's ask when it names no pull request: the words such an answer is given in. */
const ANSWERS_AN_ASK = /\breading [12]\b|\bdeparture\b|\bkeep the plan\b|\bhold the plan\b|\baccept(?:ed)?\b/i;

/** What a session's ask says when it puts a reviewer's question: a pull request named in another ask is another question. */
const ASKS_FOR_A_DECISION = /needs a decision|plan decision/i;

/** A heading's name that is an agent's, not a person's. */
const AGENT = /^(?:the planner|the board|.*'s worker)$/i;

/** A time of day an entry states about itself. */
const CLOCK = /\b([01]\d|2[0-3]):([0-5]\d)\b/;

/**
 * `description` as it stood before `day`, as far as its Decisions tell: every section stamped with that day or a later one is taken out. One that names no day stays: every answer the board writes is stamped, and a plan's own decision sections are not. Its other text is as it is now, which the tracker does not hold the past of. PURE.
 *
 * @param description the ticket's description now
 * @param day the day the question was asked, as YYYY-MM-DD
 */
export function withoutDecisionsFrom(description: string, day: string): string {
  const dropped = new Set(decisionSections(description).filter((each) => each.day >= day).flatMap(({ from, to }) => span(from, to)));
  return linesOf(description).filter((_, at) => !dropped.has(at)).map(({ text }) => text).join("\n").trimEnd();
}

/**
 * Each `Decisions` section of `description`, outside code fences, with who wrote it and on which day; both empty when its heading names none. PURE.
 *
 * @param description the ticket's description
 */
export function decisionSections(description: string): readonly DatedSection[] {
  const lines = linesOf(description);
  return lines.flatMap(({ text, fenced }, from) => {
    const heading = fenced ? null : HEADING.exec(text);
    if (heading === null) return [];
    const to = sectionEnd(lines, from, heading[1].length);
    const [, who = "", day = ""] = STAMP.exec(heading[2] ?? "") ?? [];
    return { who: who.trim(), day, from, to, text: lines.slice(from + 1, to).map((line) => line.text).join("\n").trim() };
  });
}

/**
 * The runs' questions a ticket's Decisions record a person's answer to: each Question bullet and the Answer bullet after it. PURE.
 *
 * @param description the ticket's description
 */
export function answeredQuestions(description: string): readonly QuestionAndAnswer[] {
  return persons(description).flatMap(({ text, day }) => {
    const bullets = bulletsOf(text);
    return bullets.flatMap(({ label, words }, at) => {
      const next = bullets[at + 1];
      return label === "Question" && next?.label === "Answer" ? { question: words, answer: next.words, day } : [];
    });
  });
}

/** The sections of `description` a person wrote: an automatic answer, or an agent's entry, is never the word it is scored against. PURE. */
const persons = (description: string): readonly DatedSection[] => decisionSections(description).filter(({ who, day }) => day !== "" && who.toLowerCase() !== AUTOMATIC_WHO && !AGENT.test(who));

/**
 * The bullets of a section, each with its label and whole text, the indented lines under it included. PURE.
 *
 * @param text the section's text
 */
function bulletsOf(text: string): readonly Bullet[] {
  const bullets: OpenBullet[] = [];
  for (const line of text.split("\n")) {
    const opened = BULLET.exec(line);
    if (opened === null) bullets.at(-1)?.lines.push(line.trim());
    else bullets.push({ label: opened[1], lines: [opened[2]] });
  }
  return bullets.map(({ label, lines }) => ({ label, words: lines.join("\n").trim() }));
}

/**
 * The person's answer to a reviewer's ask, or null when none can be told: the session's answer to an ask for a decision that names the pull request, put after the review; else the first entry of a person's dated on the review's day or later that names the pull request or is worded as an answer to such an ask, unless it states a time of the review's day before the review. PURE.
 *
 * @param description the ticket's description now
 * @param asked the ticket, the pull request and when the reviewer asked
 * @param sessions the answers the person's session gave to asks
 */
export function answerToReview(description: string, asked: Asked, sessions: readonly SessionAnswer[]): PastAnswer | null {
  const { ticket, url, at } = asked;
  const given = sessions.find((each) => each.key === ticket && each.at >= at && ASKS_FOR_A_DECISION.test(each.ask) && doesNamePull(each.ask, url));
  return given === undefined ? answerInDecisions(description, asked) : { answer: given.result, day: dayOf(given.answeredAt) };
}

function answerInDecisions(description: string, { url, at }: Asked): PastAnswer | null {
  const later = persons(description).filter((each) => each.day >= dayOf(at));
  const answers = later.flatMap(({ text, day }) => bulletsOf(text).filter(({ label }) => label !== "Question").map(({ words }) => ({ answer: words, day })));
  const found = answers.find(({ answer }) => doesNamePull(answer, url) || ANSWERS_AN_ASK.test(answer));
  return found === undefined || isStatedBefore(found, at) ? null : found;
}

/** Whether the entry, its `answer` on its `day`, states a time that is before `at`: it was decided before the reviewer asked, which only an entry of the review's own day can be. PURE. */
function isStatedBefore({ answer, day }: PastAnswer, at: number): boolean {
  const stated = CLOCK.exec(answer);
  return stated !== null && Date.parse(`${day}T${stated[1]}:${stated[2]}:00Z`) < at;
}

/**
 * Whether `text` names the pull request: its address, or its number after a `#`. PURE.
 *
 * @param text the words to read
 * @param url the pull request's address
 */
function doesNamePull(text: string, url: string): boolean {
  const number = url.slice(url.lastIndexOf("/") + 1);
  return text.includes(url) || new RegExp(String.raw`#${number}(?!\d)`).test(text);
}

/** The day of `at`, a time in ms, as YYYY-MM-DD in UTC. PURE. */
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/**
 * The reviewer's asks, repeats of one question on one pull request taken as one: the first of each. Two asks are one question when they quote the same plan decision; an ask that quotes none is one with the others of its pull request that quote none. PURE.
 *
 * @param asks the reviewer's `needs a decision` reviews
 * @param planDecisionsOf the plan's decisions of an ask's ticket, or null when it has none
 */
export function firstAsks(asks: readonly PostedAsk[], planDecisionsOf: PlanOf): readonly PostedAsk[] {
  const ordered = asks.toSorted((a, b) => b.at - a.at);
  return new Map(ordered.map((ask) => [questionIdOf(ask, planDecisionsOf), ask])).values().toArray().toReversed();
}

function questionIdOf({ ticket, url, verdict }: PostedAsk, planDecisionsOf: PlanOf): string {
  const read = readVerdictForAnswer(verdict);
  const plan = planDecisionsOf(ticket);
  const decision = plan === null || "parked" in read ? null : planDecisionIn(plan, read);
  return `${url} ${decision === null ? "" : compared(decision)}`;
}

/**
 * A pull request's description as it read at `at`: the newest of its edits made by then, else, with no edit by then, the oldest one kept, else the description now. PURE.
 *
 * @param now the description now
 * @param edits each edit's time in ms and the whole description it left
 * @param at when the question was asked
 */
export function bodyAt(now: string, edits: readonly PullEdit[], at: number): string {
  const ordered = edits.toSorted((a, b) => a.at - b.at);
  return (ordered.findLast((edit) => edit.at <= at) ?? ordered[0])?.body ?? now;
}

/**
 * The reviewer's asks on one pull request, of the ticket its branch or title names; none when neither names one. PURE, past the reviewer's login having been loaded.
 * @param pull the pull request and its reviews
 * @param pull.url its address
 * @param pull.headRefName its branch
 * @param pull.title its title
 * @param pull.reviews its reviews
 */
export function asksOn({ url, headRefName, title, reviews }: PastPull): PostedAsk[] {
  const ticket = /\b(?:hey|a11)-\d+\b/i.exec(`${headRefName} ${title}`)?.[0].toUpperCase();
  if (ticket === undefined) return [];
  const posted = reviews.nodes.filter(({ body, author }) => isReviewerAuthor(author?.login ?? "") && reviewVerdict(body).verdict === "needs-decision");
  return posted.flatMap(({ body, submittedAt }) => (submittedAt === null ? [] : { ticket, url, at: Date.parse(submittedAt), verdict: body }));
}

/** The asks the session answered, `sessions`, as past questions, each with the item it named when the record holds it. PURE. */
export const queuedQuestions = (sessions: readonly SessionAnswer[]): readonly RecordedQuestion[] =>
  sessions.map(({ key, ask, at, result, escalation }) => ({ key, question: ask, answer: result, day: dayOf(at), askedAt: new Date(at).toISOString(), escalation }));
