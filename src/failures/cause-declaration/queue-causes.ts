// @ts-check
/** The causes of the queue: what should be filed, promoted, completed or taken next. Relative imports only, and no top-level await, as `../cause-declaration.ts` says. */
import { declareCause, GROUPS } from "../cause-shape.ts";

export const QUEUE_CAUSES = Object.freeze([
  declareCause("ready-queue-empty", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "promotion decides what every engineer does next, and a row promoted without a Region or an "
      + "Acceptance costs more than the reading that would have caught it",
  }),
  declareCause("lane-backlog-unpromoted", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "a lane owner is the only session that may promote its own rows, so a wrong call here strands "
      + "work nobody else can pick up",
  }),
  declareCause("org-stalled", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "diagnosis from an absence: the gate found nothing and the answer is whichever of a dozen gates "
      + "silently stopped being true. Measured over 48 hours, every instance was a different shape, and "
      + "the only thing that ever noticed was a human reading a terminal.",
  }),
  declareCause("epic-unfiled", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "splitting an epic into claimable rows is the judgment the whole queue's supply rests on",
  }),
  declareCause("epic-finished", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "deciding whether a fully-closed epic is finished or merely unfiled is the same supply "
      + "judgment as splitting one, and the cheap answer is wrong half the time",
  }),
  declareCause("unclaimed-blocker-cleared", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "deciding whether one named, now-startable row should be promoted, with the row, the cleared "
      + "set and any hiding label already in the prompt -- judgment over gathered material, not a build",
  }),
  declareCause("backlog-aged-unpromoted", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already established that the row carries no wait and named its age; the output is a promotion or a "
      + "declared wait, a short judgment over one stated row",
  }),
  declareCause("ready-row-incomplete", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "low",
    why: "adding one named template section to a row, or taking the label off -- the gate hands over the "
      + "row and the section, so nothing is diagnosed and nothing is built",
  }),
  declareCause("ready-rows-untiered", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has counted and named the ready rows with no tier decision; the output is a tier label or a "
      + "`Tier: sonnet -- <reason>` line on each, a judgment over each row's Acceptance already in the prompt",
  }),
  declareCause("row-off-board", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the rows with no Project 1 item; the output is adding each at the Status its "
      + "label says and declaring a release where none exists",
  }),
  declareCause("ready-row-unclaimed", GROUPS.ACTION_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "building a row is multi-step, but no measurement shows sonnet failing it -- agent-practices "
      + "reserves opus for a cheaper tier measurably getting it wrong, and that evidence does not exist",
  }),
  declareCause("ready-row-unclaimable", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already read and quoted the claim's refusal; the output is a decision about whose "
      + "tree it is, over a fact already in the prompt",
  }),
]);
