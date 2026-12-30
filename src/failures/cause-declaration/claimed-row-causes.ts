// @ts-check
/** The causes of a row somebody holds or waits on: questions, answers, blockers, stalls and its close. Relative imports only, and no top-level await, as `../cause-declaration.ts` says. */
import { declareCause, GROUPS } from "../cause-shape.ts";

export const CLAIMED_ROW_CAUSES = Object.freeze([
  declareCause("chairman-blocked", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the output is a brief for a person outside the org, and a vague one costs another day of "
      + "everything downstream standing still",
  }),
  declareCause("chairman-answered", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "low",
    why: "reading one row and doing one of two label writes over times the gate already compared",
  }),
  declareCause("answer-owed", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "a question that reached another session is one the asker could not answer, with someone "
      + "already stopped waiting on the reply",
  }),
  declareCause("blocked-unexaminable", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "judging whether a claim nobody can evaluate still holds is exactly the work a machine cannot do",
  }),
  declareCause("blocker-cleared", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "resuming a parked claim is the same multi-step build as taking a fresh row, with the prior "
      + "state to re-establish on top of it",
  }),
  declareCause("claimed-row-amended", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "reading one declared constraint against work already in hand -- the gate hands over the marker "
      + "and the row, so nothing here is diagnosed from an absence and nothing is built from scratch",
  }),
  declareCause("row-branch-unshipped", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "reading one branch's diff and choosing between three named one-command exits -- the work "
      + "already exists on origin, so nothing here is built and nothing is diagnosed from an absence",
  }),
  declareCause("claim-stalled", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already read the claim and named what has not moved; the output is one commit, push or comment, "
      + "or a declared wait, by a session that is mid-build with its context loaded",
  }),
  declareCause("verified-close", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has read the claimant's VERIFIED note and its idle interval; the output is one close naming each Done-when "
      + "item and its reading, or the item that is not met, by a judgment over the row's own stated criteria",
  }),
  declareCause("row-call-count-signal", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the row and its call count; the output is a judgment about whether to "
      + "split it, over a number already in the prompt",
  }),
  declareCause("answer-label-unexplained", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the bare label and when it was applied; the output is posting the "
      + "question or removing the label, by a session that already holds the row",
  }),
  declareCause("answer-given", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the answer's author, time and comment; the claimant that asked "
      + "reads one comment and resumes work it was stopped on",
  }),
  declareCause("row-closed-under-open-half", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the closed row and the open pull request that still closes it; the output is a decision to reopen the row or say why not, "
      + "over a fact already in the prompt",
  }),
]);
