// @ts-check
/** The causes of the machine and of the organisation itself: the primary, the units, the logins, the disk, the tick and its health. Relative imports only, and no top-level await, as `../cause-declaration.ts` says. */
import { declareCause, GROUPS } from "../cause-shape.ts";

export const HOST_AND_ORG_CAUSES = Object.freeze([
  declareCause("primary-stale", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "salvaging or clearing a named set of uncommitted edits in the primary and re-running `primary:update` -- the "
      + "gate hands over the paths and the commit distance, so nothing is diagnosed from an absence",
  }),
  declareCause("host-units-stale", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "confirming no drifting unit is a live orphan before running a remedy that deletes unshipped "
      + "units is judgment, but a bounded one the order's own procedure carries",
  }),
  declareCause("reviewer-auth-failed", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the instances and the signal; the output is a short brief for the "
      + "chairman, whose only action is a re-login no session can perform",
  }),
  declareCause("disk-headroom-low", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already read the filesystem and named the low resource; the output is a decision about "
      + "what to remove, and a full disk is the one fault that stops every session at once",
  }),
  declareCause("tick-overran", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "a killed tick left no cost line and no trend, so the tick has only found its marker; the output is a decision about which phase to chase "
      + "and who owns it, over figures the order states (a slow tick is recorded on a standing row and wakes nobody)",
  }),
  declareCause("repeating-log-line", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already counted the run and quoted the line; the output is a fix, a row filed ready, or an allowlist entry "
      + "with its reason, chosen by reading what one stated line reports",
  }),
  declareCause("org-health", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the gate read a number that says nothing is landing, a red PR is unattended, a row is refused or the primary is stale; "
      + "the output is which link is stuck and a fix or a ready row, diagnosed from an absence",
  }),
  declareCause("org-retrospective", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the gate has computed the numbers; the output is finding the class behind each one that worsened and filing a "
      + "row whose test covers the class -- reasoning no script does, once a day",
  }),
]);
