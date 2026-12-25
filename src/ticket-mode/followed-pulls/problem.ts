// @ts-check
/** What waits on a person about a followed pull request, in words, and the one line that says how it stands. PURE. */
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host.types.ts";
import type { BodyRed } from "../body-checks/body-rerun.ts";
import { checkVerdict } from "../pull-reading/check-verdict.ts";
import { decisionVerdict, reviewWordAt } from "../reviewer-port/reviewer-port.ts";
import { reviewBody, verdictAtHead } from "../ticketless-pulls/detect.ts";
import type { FollowedLook, FollowedProblem } from "./store.ts";

/** One look's reads of a pull request, at one head: its review `state`, its `feedback`, whether its checks that are not green wait only for its review (`isWaitingForReview`), which that review mends, and what its red checks are to its description (`body`, HEY-369). */
export type FollowedRead = Readonly<{ state: ReviewState; feedback: PullFeedback; isWaitingForReview: boolean; body: BodyRed }>;

/** The most characters of a review's sentence an item quotes. */
const QUOTED_CHARS = 240;

/** A line that only names the review: a heading, or the reviewer's opening line, which says the head and the verdict the item says already. */
const TITLE_LINE = /^(?:#|\W*(?:re-)?(?:review|read) of\b)/i;

/** What a sentence may follow at the start of a line: a list's marker, a quote's, or emphasis. */
const LINE_MARKS = /^(?:[-*+>]\s+|\d+[.)]\s+)*[*_]*/;

/**
 * The causes that wait on a person at the head of `read`, joined, or null when there is none: a conflict, red checks by name, a review that asks for changes, with its first sentence, one that asks for a decision, and a removal from the merge queue.
 * @param read the look's reads
 * @param removal what is said of the merge queue's removals, or null
 */
export function problemWords(read: FollowedRead, removal: string | null = null): string | null {
  const causes = [conflictWords(read), redWords(read), changesWords(read.state), decisionWords(read.state), removal].filter((words): words is string => words !== null);
  return causes.length === 0 ? null : causes.join("; ");
}

const conflictWords = ({ feedback }: FollowedRead): string | null => (feedback.conflicting ? `conflicts with ${feedback.base ?? "its base"}` : null);

const redWords = ({ feedback, isWaitingForReview, body }: FollowedRead): string | null => {
  if (feedback.failing.length === 0 || isWaitingForReview) return null;
  return body.state === "other" ? `is red: ${feedback.failing.join(", ")}` : bodyWords(body);
};

/** The words for a red that is the description's to mend, at the stage `state` says, naming the jobs of `checks`. */
function bodyWords({ state, checks }: Exclude<BodyRed, { state: "other" }>): string {
  if (state === "waiting") return "the description was edited; its checks rerun when the run ends";
  const red = `is red on its description: ${checks.map(({ job }) => job).join(", ")}`;
  return state === "unedited" ? red : `${red}; the description was edited, but no rerun started`;
}

/**
 * What the item of the pull request at `url` does about a red on its description, when `causes` holds nothing else: its own act, and that it is watched while the rerun is to come. Empty otherwise, so another cause keeps the usual act.
 * @param read the look's reads
 * @param causes the causes the item names
 * @param url the pull request's address
 */
export function bodyActOf(read: FollowedRead, causes: string, url: string): Pick<FollowedProblem, "act" | "isWaiting"> {
  const { body } = read;
  if (body.state === "other" || causes !== redWords(read)) return {};
  if (body.state === "waiting") return { act: "nothing to do: it comes back under needs you if the rerun fails or does not start", isWaiting: true };
  if (body.state === "not-rerun") return { act: `rerun_checks(pull: "${url}")` };
  const then = body.isFromFork === true ? `then rerun_checks(pull: "${url}"), since a pull request from a fork is not rerun by itself` : "the failed checks then rerun by themselves, with no commit";
  return { act: `add to the description: ${body.checks.map(({ add }) => add).join("; ")}; ${then}` };
}

/** The words for the newest review at `state`'s head that takes a side, when it asks for changes; else null. */
function changesWords(state: ReviewState): string | null {
  const verdict = verdictAtHead(state);
  if (verdict?.state !== "CHANGES_REQUESTED") return null;
  return `${verdict.author} asks for changes${quoted(reviewBody(state, verdict.commit, verdict.at) ?? verdict.body ?? "")}`;
}

/** The words for the reviewer's standing question among `reviews` at `head`, with its first sentence; null when it asks none. */
function decisionWords({ reviews, head }: ReviewState): string | null {
  const asking = decisionVerdict(reviews, head);
  return asking === null ? null : `${asking.author} asks for a decision${quoted(asking.body ?? "")}`;
}

/** The first sentence of a review's `body`, quoted to follow what the review asks for; empty when it says none. PURE. */
function quoted(body: string): string {
  const sentence = firstSentence(body);
  return sentence === "" ? "" : `: "${sentence}"`;
}

/**
 * The first sentence of a review's `body` that says something, past its title lines, on one line; empty when it has none.
 * @param body the review's text
 */
export function firstSentence(body: string): string {
  const line = body.split("\n").map((each) => each.trim()).find((each) => each !== "" && !TITLE_LINE.test(each)) ?? "";
  const text = line.replace(LINE_MARKS, "").replaceAll("**", "");
  const sentence = /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;
  return sentence.length > QUOTED_CHARS ? `${sentence.slice(0, QUOTED_CHARS - 1)}…` : sentence;
}

/**
 * How a followed pull request stands, in one line: what waits on a person, else its review's word, else where its review is, else what its checks wait for.
 * @param read the look's reads
 * @param found what the look found besides: the problem's `words`, the head a review was `asked` at, and the start that was `refused`
 */
export function stateLine(read: FollowedRead, found: Readonly<{ words: string | null }> & Pick<FollowedLook, "asked" | "refused">): string {
  const { state } = read;
  if (found.words !== null) return found.words;
  return reviewWordAt(state.reviews, state.head) ?? unreviewedWords(read, found);
}

/** How the head of a read's `state`, which has no review, stands, given the head its review was `asked` at and the start that was `refused`. */
function unreviewedWords({ state }: FollowedRead, { asked, refused }: Pick<FollowedLook, "asked" | "refused">): string {
  if (asked === state.head) return "waits for its review";
  if (refused?.head === state.head) return `no reviewer started: ${refused.words}`;
  const verdict = checkVerdict(state);
  return verdict.green ? "green, its review is about to start" : `waits for its checks: ${verdict.reason}`;
}
