// @ts-check
/**
 * module: the note a reviewer's `needs a decision` verdict leaves on its run (HEY-82) -- PURE
 *
 * A DEPARTURE FROM A PLAN DECISION WHOSE PREMISE IS FALSE IS A PERSON'S TO SETTLE: no worker can change the plan, so a block over it loops (A11-583, three rounds). The reviewer's verdict quotes the decision and gives two readings, and the run that
 * holds the pull request gets this note as its `handedBack`, so the board reads Needs you with both readings in its reason. The person answers with `add_decision` on the ticket, and the note goes once they have, or once the head moves or a newer
 * verdict stands.
 */
import type { PullRead } from "../board-view/pull-reviews/pull-review-state.types.ts";
import { openPulls, type ViewEntry } from "../board-view/view-types-and-filters.ts";
import { ANSWERED_WAIT_MS } from "./answered-question.ts";
import type { Late } from "./answered-question.types.ts";
import type { NotedVerdict } from "./decision-verdict.types.ts";
import { DECISION_ASK_OPENING } from "./escalation.ts";

/** The most of a verdict the note quotes, in characters: a decision and two short readings. The whole verdict is on the pull request. */
export const DECISION_NOTE_CHARS = 1200;

/** How a decision note reads once written: the board recognises its own `handedBack` by this form, as it does a stale block's, and clears no other. */
export const DECISION_VERDICT_LINE = new RegExp(`^${DECISION_ASK_OPENING}\\S+ at \`[^\`]*\`: `);

/** Whether `text` is a decision note the board wrote. PURE. */
export const isDecisionVerdictNote = (text: string | undefined): boolean => text !== undefined && DECISION_VERDICT_LINE.test(text);

/** What a note says of a question that is back although it was answered (HEY-466). It holds no minute count of its own run, so the note is the same on every watch and logs one event. */
const LATE_WORDS: Readonly<Record<Late, string>> = {
  unstarted: `the ticket has a newer answer, but no re-review has started in ${ANSWERED_WAIT_MS / 60_000} minutes`,
  ended: "the ticket has a newer answer, but its re-review ended with no verdict",
};

/** The note for the verdict `body` on the pull request at `url` and its `head`: the sentence that names them, then the verdict quoted. PURE. */
export const decisionVerdictNote = (url: string, head: string, body: string): string => verdictNote({ url, head, body });

/** {@link decisionVerdictNote} of the verdict `body` at `head` of `url`, saying why the question is back when `late` says so. PURE. */
const verdictNote = ({ url, head, body, late }: NotedVerdict): string =>
  `${DECISION_ASK_OPENING}${url} at \`${head.slice(0, 8)}\`: ${late === undefined ? "" : LATE_WORDS[late]}\n\n${cutAtLine(body.trim()).split("\n").map((line) => `> ${line}`.trimEnd()).join("\n")}`;

/** `text` cut to {@link DECISION_NOTE_CHARS} at the end of a line, saying that it was; a first line that long is cut where it stands. PURE. */
function cutAtLine(text: string): string {
  if (text.length <= DECISION_NOTE_CHARS) return text;
  const kept = text.slice(0, DECISION_NOTE_CHARS);
  const end = kept.lastIndexOf("\n");
  return `${end > 0 ? kept.slice(0, end) : kept}\n[cut: the whole verdict is on the pull request]`;
}

/** The note for the run `entry`, one part for each of its open pull requests whose verdict asks for a decision and has not been answered since (see {@link isAnsweredSince}), or null when none does. `reads` is what the pool read of each pull request (`pullReads`). PURE. */
export function decisionNoteOf(entry: ViewEntry, reads: ReadonlyMap<string, PullRead>): string | null {
  const asked: string[] = [];
  for (const { url } of openPulls(entry)) {
    const read = reads.get(url);
    if (read?.decision !== undefined && !isAnsweredSince(entry, url, read)) asked.push(verdictNote({ url, head: read.head, body: read.decision, late: read.late }));
  }
  return asked.length === 0 ? null : asked.join("\n\n");
}

/**
 * Whether the watch's own record of the pull request at `url` has moved past the question `read` carries (HEY-118): the head is no longer the one the verdict was read at, or the newest verdict at it approves. The reviewer sweep's read can be minutes older than the watch's,
 * so the card follows the newer of the two. `entry` is the run, `url` the pull request and `read` what the sweep read of it. An approval at the head is newer than the question because the door posts no `needs a decision` over a standing approval at the head. Requested changes are NOT read here: a block that stood before the question (the re-review of a
 * block, HEY-82) is at the head too, and `pullHeads` holds no time to tell the two orders apart, so the reviewer's own look decides that. PURE.
 */
function isAnsweredSince(entry: ViewEntry, url: string, read: PullRead): boolean {
  const recorded = entry.pullHeads?.[url];
  return recorded !== undefined && (recorded.head !== read.head || recorded.review === "approved");
}
