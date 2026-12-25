// @ts-check
import type { StackMergeFacts, StackMergeRequest } from "../../plugins/contracts/code-host.types.ts";

/** How long the board waits for the arm bot before it asks again about the same head: the arm bot's job runs for about a minute, and a refusal it left is read before this runs out. */
export const STACK_MERGE_ASK_AGAIN_MS = 15 * 60_000;

/** The head the board last asked the arm bot about, and when (the pool's clock). */
export type StackMergeAsk = Readonly<{ head: string; at: number }>;

export type StackMergeStepInput = Readonly<{
  url: string;
  facts: StackMergeFacts;
  /** Whether the pull request is approved at the head the facts name, with no required check red or running there. */
  ready: boolean;
  /** The last time the board asked the arm bot about this pull request, if it did. */
  asked: StackMergeAsk | undefined;
  now: number;
}>;

/** What to do for one pull request: ask the arm bot to merge it, and the note the card shows for it (null: nothing to say). */
export type StackMergeStep = Readonly<{ ask: boolean; note: string | null }>;

const REFUSAL_NOTE_LEAD = "GitHub refused the stack merge of ";
const HAND_BACK_NOTE_LEAD = "The board could not hand ";

const NOTHING: StackMergeStep = { ask: false, note: null };

/**
 * Whether the pull request is in a stack, still open, and the bottom member that is left: its base is the default branch, so every member below it has merged. PURE.
 * @param given the pull request's facts from GitHub
 * @param given.stacked whether the pull request is in a stack
 * @param given.settled how it was settled (merged or queued), or null while it is open
 * @param given.base the branch it merges into
 * @param given.defaultBranch the repository's default branch
 */
const isOpenBottomMember = ({ stacked, settled, base, defaultBranch }: StackMergeFacts): boolean => stacked && settled === null && base === defaultBranch;

/**
 * What the board does for one pull request. A pull request that is not in a stack stays with the arm bot's auto-merge, and one already merged or queued is settled. One whose base is not the default branch has a member below it still open, so the stack
 * merge would take that one too: it waits (the card already says what the run is stacked on). One that is not ready waits for its review and checks. A ready one is asked about, unless GitHub refused it at this head (then the card says why, and the board does not ask again)
 * or the board asked about this head less than {@link STACK_MERGE_ASK_AGAIN_MS} ago. PURE.
 * GitHub refuses auto-merge for a pull request in a stack, so the arm bot merges it with the stack merge once it is approved and green (`auto-arm.yml`, job `arm-approved`). The arm bot starts on an approving review, and a stacked pull request that turns ready later gets no second event, so the board asks it again. THE BOARD NEVER MERGES: asking is a dispatch of the arm bot's own job, which re-reads the pull request and trusts nothing the dispatch says. A refusal holds only for the head it was given at (a push after changes were requested, or a rebase after a member below merged, moves it), so a head that moves makes the board ask again.
 * @param given the pull request and the board's state for it
 * @param given.url the pull request's GitHub address
 * @param given.facts what GitHub says of the pull request: its stack, base, default branch, head, settlement and refusal
 * @param given.ready whether it is approved at its head, with no required check red or running there
 * @param given.asked the head the board last asked the arm bot about and when, or undefined when it has not asked
 * @param given.now the board's clock, in milliseconds
 */
export function stackMergeStep({ url, facts, ready, asked, now }: StackMergeStepInput): StackMergeStep {
  if (!isOpenBottomMember(facts) || !ready) return NOTHING;
  if (facts.refusal !== null && facts.refusal.head === facts.head) return { ask: false, note: refusalNote(url, facts.refusal.reason) };
  const waiting = asked !== undefined && asked.head === facts.head && now - asked.at < STACK_MERGE_ASK_AGAIN_MS;
  return { ask: !waiting, note: null };
}

/**
 * The repository (`owner/name`) and number of the pull request a GitHub address names, or null for any other address. PURE.
 * @param url the pull request's address
 */
export function stackMergeRequestOf(url: string): StackMergeRequest | null {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)\/?$/.exec(url);
  return match === null ? null : { repo: match[1], number: Number(match[2]) };
}

/**
 * The note for a pull request GitHub refused the stack merge of.
 * @param url the pull request's address
 * @param reason the refusal's reason, as GitHub words it
 */
export const refusalNote = (url: string, reason: string): string => `${REFUSAL_NOTE_LEAD}${url}: ${reason}`;

/** Whether the `note` of a pull request says GitHub refused its stack merge. PURE. */
export const isRefusalNote = (note: string): boolean => note.startsWith(REFUSAL_NOTE_LEAD);

/**
 * The note for a pull request the arm bot could not be asked about.
 * @param url the pull request's address
 * @param reason why the arm bot could not be asked
 */
export const handBackNote = (url: string, reason: string): string => `${HAND_BACK_NOTE_LEAD}${url} to the arm bot: ${reason}`;

/**
 * Whether a run's per-pull-request note is one the stack merge wrote, so the sweep of the bases neither keeps nor clears it, and the stack merge keeps no other. PURE.
 * @param note the run's note for one pull request
 */
export const isStackMergeNote = (note: string): boolean => note.startsWith(REFUSAL_NOTE_LEAD) || note.startsWith(HAND_BACK_NOTE_LEAD);
