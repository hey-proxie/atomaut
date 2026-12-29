// @ts-check
/** The causes of a pull request: its review, its checks, its merge, and the trunk it lands on. Relative imports only, and no top-level await, as `../cause-declaration.ts` says. */
import { declareCause, GROUPS } from "../cause-shape.ts";

export const PULL_REQUEST_CAUSES = Object.freeze([
  declareCause("draft-awaiting-verdict", GROUPS.ACTION, {
    kind: "codex",
    model: "gpt-5.6-luna",
    effort: "medium",
    why: "review is judgment over a bounded diff, on the model the chairman named; effort one notch "
      + "below the box's global `high` because a wrong `convinced` merges bad code",
  }),
  declareCause("draft-convinced-not-ready", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "promotion is a one-comment decision someone else already reasoned about -- the judgment was "
      + "spent writing the verdict, not reading it",
  }),
  declareCause("verdict-not-convinced", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "two recipients, both high -- the PR's own session reworking a refusal is debugging against an "
      + "argument, where a wrong guess costs a CI cycle; and on an unlabelled PR product-manager weighs "
      + "whether the objection stands, where a wrong call abandons a good change or overrides a refusal",
  }),
  declareCause("pr-checks-failing", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "fixing a red build is debugging, and a wrong guess costs a full CI cycle on top of the tokens, "
      + "so the cheaper tier is not cheaper here",
  }),
  declareCause("pr-approval-not-counted", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the approval is in hand and the question is which of several rules is still owed; a wrong guess "
      + "re-asks a reviewer who already answered, or routes a PR to an owner who cannot fix it",
  }),
  declareCause("pr-green-unarmed", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the act is one command; telling a repository-wide credential outage from one PR that missed "
      + "its arming event is the judgment, and the cheap answer leaves the outage running",
  }),
  declareCause("closes-unresolved-repo-wide", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "low",
    why: "reading whether GitHub is degraded and whether the post-merge closer ran, over a named set of pull "
      + "requests -- the gate hands over the set and its age, so nothing is built and nothing is inferred",
  }),
  declareCause("pr-review-blocked", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the act is one command; telling an unreviewed pull request from a refused one -- and a live "
      + "refusal from one posted at a head the author has already fixed -- is the judgment",
  }),
  declareCause("pr-merge-conflict", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "resolving a merge conflict is judgment about which side of each hunk wins, and a wrong guess "
      + "either costs a CI cycle or silently drops the other pull request's change",
  }),
  declareCause("trunk-red", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "a red trunk is a debugging job on the branch every pull request lands on, so a wrong guess costs "
      + "the whole org a CI cycle, and the cheaper tier is not cheaper here",
  }),
  declareCause("verdict-comment-unreviewed", GROUPS.ACTION, {
    kind: "codex",
    model: "gpt-5.6-luna",
    effort: "low",
    why: "the verdict already exists as a comment; the act is one `pr-review-verdict` call, so the "
      + "reasoning was spent writing it and low effort is enough to re-post it correctly",
  }),
  declareCause("awaiting-evidence-stale", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the act is routing a short list of stalled waits, and the order already carries the pull requests "
      + "and the label's age",
  }),
  declareCause("hold-holder-idle", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has read the hold, its holder's status and what was declared; the output is a release or a field naming the wait, "
      + "or a decision on the pull request with its reason written there",
  }),
  declareCause("pr-codeowner-review-missing", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the order names the pull request, and the judgment is reading a pipeline diff before approving "
      + "or refusing it -- the one review #1756 makes load-bearing for the whole merge queue",
  }),
]);
