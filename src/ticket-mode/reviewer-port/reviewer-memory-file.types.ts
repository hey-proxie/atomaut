import type { ReviewBlock, ReviewBrief } from "../../plugins/contracts/reviewer.types.ts";
import type { Question } from "../decisions/answered-question.types.ts";
import type { ReviewerStart } from "./reviewer-restarts.types.ts";


/**
 * What a re-post of a reviewer's verdict has done for one `url@head` (A11-83): how many attempts were made, and the reason the last one was refused.
 * Kept on disk, so a restart does not reset the count. `fresh` is set once the pool has started a FRESH reviewer for the head after the first one ended with no verdict file and its one
 * prompt came to nothing (A11-459): a head gets one, and a second ending with no file is the failure the run says. `retryAt` is set once the pool has given up on the head's verdict that way (A11-485): at that time (epoch ms) it starts
 * the cycle again with a fresh reviewer, so a give-up is moved on by the pool and never parked for a person. On disk, so a restart keeps the retry. `since` is set on the record of a RE-REVIEW's verdict (HEY-145): the time of the
 * look of the re-review it belongs to, which tells it from a first review's record and from an earlier re-review's.
 * `blocked` is set once the head's reviewer said it can give no verdict (HEY-275): the pool then prompts, starts and schedules nothing for the head by itself. An older board ignores it.
 */
export type Repost = { attempts: number; reason?: string; fresh?: true; retryAt?: number; since?: number; blocked?: Blocked; asked?: number };

/** Why a head's reviewer could give no verdict (HEY-275), its words cleaned, when it wrote so (`at`, epoch ms), and when the worker was `asked` to mend the acceptance, once for the head. */
export type Blocked = ReviewBlock & Readonly<{
  asked?: number;
  /** Set for a head held back for its paperwork (HEY-375): each miss, the digest of the body they were read from, and the release of the tool that read them, absent on a hold kept before HEY-689. */
  misses?: readonly string[];
  body?: string;
  release?: string;
}>;

/**
 * What a reviewer was started against for one `url@head` (A11-235): when it started, and the pull request body it was started with. A description edit is not a new head, so this is what a later look compares
 * the body with, and the time a reply has to follow. The newest start of the head is the one kept. `decisions` is the ticket's decisions the start was briefed with, empty when it was briefed with none (A11-250);
 * a look written before then has none, and its decisions are unknown: the head is never re-reviewed for them. A Decisions change is a new decision, so this is what a later look compares them with. `plan` is the plan's decisions the start was briefed
 * with (A11-290), kept the same way: a planner's amendment of a decision is a new decision too, and a look without it is never re-reviewed for the plan. `decided` is the lines of the ticket's Decisions that changed and so summoned this re-review (A11-290),
 * absent for a start no Decisions change summoned: a re-review that stays not convinced after them is a stand-off the planner is shown at once. `rereview` is what a re-review's brief was told had
 * answered the review (HEY-141), so a re-review a restart took is briefed with it again: the look then holds the description and the Decisions as that start saw them, and no later comparison finds the change.
 * A re-review started again with that same brief keeps the look it stands in for (HEY-145), so what arrived since is still new to a later comparison, and `startedAt` then says when the reviewer that runs now was started.
 * `briefed` is the ticket's decisions the reviewer that runs NOW was started with (HEY-325), which `decisions` is not for a stand-in: absent for a reviewer the board only adopted, or one no run's ticket briefed.
 * `seat` is the label of the seat the reviewer was started in (HEY-341), absent for one only adopted. `asked` is the `needs a decision` the door would not post, kept for the card, and `askedAt` is when the board kept it (HEY-146): a session's answer counts for it only when it is newer than that. A look kept before then has `asked` and no `askedAt`, and its answers are counted from `at`.
 * `answeredAt` is when the board first saw a person's answer to the head's question (HEY-466), and `answeredAsk` is a kept ask that a person's answer summoned this start over: it is still the question if the start ends with no verdict.
 */
export type Look = { at: number; startedAt?: number; body: string; decisions?: string; briefed?: string; plan?: string; decided?: string; asked?: string; askedAt?: number; answeredAt?: number; answeredAsk?: Question; refusedOver?: string; rereview?: ReviewBrief["rereview"]; seat?: string };

/**
 * What herdr's refusals to start the reviewer for one `url@head` have come to (A11-241): herdr's reason for the last one, and how many in a row gave that same reason. A different reason starts the count again at 1.
 * Kept on disk, so a restart does not reset the count and `atomaut doctor`, a separate process, can read it.
 */
export type StartRefusal = { reason: string; count: number };

/**
 * The reviewer's approval the board recorded for a head with an equal patch (A11-482): the commit it was given at (`from`), the review's address, when the board recorded it, and when it asked the arm bot to arm the pull request
 * (`asked`, absent until an ask was made). A stacked pull request rebased onto main after the one below it merged has a new head and the same patch, and the verdict door refuses a second review there.
 */
export type Carried = { from: string; review: string; at: number; asked?: number };

/**
 * What a pool remembers of its reviewers across a restart: the head each seat's reviewer was started for (`heads`, by seat label), the reviewers
 * started (`started`, `url@head`), the verdicts a worker was asked to answer (`resumed`, `url@head`), the re-posts of a verdict not on its pull request
 * (`reposts`, `url@head`), the heads a reply to a block earned one re-review of (`rereviewed`, `url@head`, A11-156), and when each OTHER instance was last seen under the review claim's
 * context on any head (`seen`, by instance name, epoch ms, A11-172), and why a reviewer started WITHOUT a claim has none (`unclaimed`, `url@head` to GitHub's reason, A11-172), which the board keeps saying
 * while it runs, across a restart and for a `ticket:review` start too, and the look each head's newest start had (`looks`, `url@head`, A11-235), and herdr's refusals to start a head's reviewer (`refusals`, `url@head`, A11-241), and the approvals carried to a head with an equal patch (`carried`, `url@head`, A11-482), and the reviewer starts of the last hour, each marked when it was a restart (`starts`, A11-519). The pool holds it and the port reads `heads` and writes `seen`.
 */
export type ReviewerMemory = { heads: Map<string, string>; started: Set<string>; resumed: Set<string>; reposts: Map<string, Repost>; rereviewed: Set<string>; seen: Map<string, number>; unclaimed: Map<string, string>; looks: Map<string, Look>; refusals: Map<string, StartRefusal>; carried: Map<string, Carried>; starts: ReviewerStart[] };

export type MemoryRead = { memory: ReviewerMemory; unreadable: boolean };

/** The pull request and the head a `url@head` key names. */
export type HeadKey = { url: string; head: string };

/** What reading the memory file gave: its text, or that it could not be read (`unreadable`, false when it is not there). */
export type MemoryFileRead = { text: string } | { unreadable: boolean };

/** A check that a value read back from the memory file is of the type `T`. */
export type EntryGuard<T> = (item: unknown) => item is T;

/** The memory file's JSON object, before it is checked. */
export type MemoryFields = Readonly<Record<string, unknown>>;

/** A memory file's fields after the check: the three it must have are the types `writeReviewerMemory` writes. */
export type MemoryData = MemoryFields & Readonly<{ heads: Record<string, string>; started: string[]; resumed: string[] }>;
