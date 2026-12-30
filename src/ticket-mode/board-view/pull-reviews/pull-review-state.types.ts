import type { Late, Question } from "../../decisions/answered-question.types.ts";

/** A verdict word the reviewer's reviews carry: its approval, its requested changes, its `needs a decision` comment, or a review a person dismissed. */
export type ReviewWord = "approved" | "changes requested" | "needs a decision" | "dismissed";

/**
 * What the pool read about one open pull request at its current head: the head, whether its checks have settled green, whether a reviewer is live for
 * that head, the verdict the reviewer posted on that head, the newest verdict on an earlier head, why the last start was refused (null when it was not), and
 * the verdict that is not on the pull request, as the pool says it (null when none), and the expired claim this instance took over on this head, as the pool
 * says it (absent when it took none). `rereview` is set while a re-review of the head is under way, asked by a reply to the reviewer's block with no new commit. `unclaimed` is set
 * when the head's claim could not be written: its `reason` is GitHub's, and `started` is whether the reviewer runs anyway (this instance is the only one seen) or none was started.
 * `dialog` is the first line of the dialog the reviewer is stopped on and the board cannot answer; it is absent on a look that finds none.
 */
export type PullRead = Readonly<{
  head: string;
  settled: boolean;
  reviewing: boolean;
  verdict: ReviewWord | null;
  earlier: Readonly<{ head: string; word: ReviewWord }> | null;
  refusal: string | null;
  unposted: string | null;
  tookOver?: string;
  rereview?: boolean;
  unclaimed?: Readonly<{ reason: string; started: boolean }>;
  dialog?: string;
  /** The reviewer's `needs a decision` verdict a person has to act on: not answered yet, or answered with no re-review in time (`late`). Its whole text; absent on a look that finds none. */
  decision?: string;
  /** Why `decision` is back although it was answered (HEY-466). */
  late?: Late;
  /** The standing `needs a decision` at the head, whether answered or not, so it can be judged again at the time it is flagged (HEY-466). */
  question?: Question;
}>;
