/**
 * Whether a reviewer may be started for an order: a named cause refuses it, never a count (HEY-91).
 *
 * @module
 */

import { reviewerInstance } from "../../../review/review-attribution/reviewer-instance.ts";
import { INSIDE, OUTSIDE } from "../../../review/review-trust.ts";
import type { ReviewerEntry,WorkspaceAgent } from "../reviewer-invocation.types.ts";
import type { AgentStatusHolder, LabelledWorkspaceAgent, ReviewerInstanceOrder, ReviewerStartAnswer, ReviewerStartOrder, SessionCauseOrder,StartedReviewer } from "./may-start.types.ts";

/**
 * The causes whose recipient is the pull request's reviewer, and so the only ones a reviewer INSTANCE is started for.
 * A SIBLING OF `SPAWN_CAUSES`, NEVER A WIDENING OF IT: that list is the engineer pilot's and #1950's 20-clean-cycles
 * counter is running on it, so a reviewer cause added there would start counting as an engineer cycle.
 */
export const REVIEWER_CAUSES = Object.freeze(["draft-awaiting-verdict", "verdict-comment-unreviewed"]);

/** The record of started instances that have not ended: `{ "reviewer-<n>": { spawnedAt } }`. */
export const REVIEWER_REGISTRY_FILE = "reviewer-instances.json";

/**
 * The first half of a reviewer's start, shared with the async form: the session to start, or the refusal. PURE but for the registry read.
 * #1311: AN ORDER THAT DOES NOT SAY WHETHER ITS PULL REQUEST IS INSIDE IS NOT STARTED. The trust is decided where the order is made (`review-trust.ts`);
 * a spawn that found it missing would be deciding it itself, and it must not be the default.
 * @param order the order to start a reviewer for
 * @param order.session the session the reviewer would be started in
 * @param order.cause the order's cause, when it has one
 * @param order.causeKey the order's cause key, when it carries one
 * @param order.trust whether the pull request is inside the org or outside it
 * @param agents the workspace's agents, by label and status
 * @param registry what this path started and has not ended
 */
export function reviewerToStart(order: ReviewerStartOrder, agents: WorkspaceAgent[], registry?: Record<string, ReviewerEntry>): ReviewerStartAnswer {
  if (order.trust !== INSIDE && order.trust !== OUTSIDE) return { refusal: `no reviewer spawn for "${order.session}": the order does not say whether its pull request is inside the org` };
  const reviewer = spawnableReviewer(order, agents, registry);
  return reviewer;
}

/**
 * May a reviewer instance be started for this order, or why not. THERE IS NO COUNT IN THIS FUNCTION AND NO REFUSAL
 * MAY CITE ONE (#2401, Done-when 2; the chairman ruled the pool follows the pull requests waiting): a start
 * refuses for a NAMED CAUSE -- the order is not for an instance, the label is in use, or the label was started
 * earlier and herdr does not list it now.
 *
 * THE LAST IS WHAT THE OLD PER-TICK LIMIT WAS FOR. A partial workspace list reads every instance as absent, and
 * without a limit a tick would start a SECOND process under every waiting pull request's label. The registry is
 * the tick's own record of what it started, so an instance it started and cannot see is refused rather than
 * duplicated -- a duplicate label makes `route` ambiguous. If the instance really died, the refusal says how to
 * clear it.
 *
 *
 * @param order the order to start a reviewer instance for
 * @param order.session the instance's session, the label herdr names the pane
 * @param [order.cause] the order's cause, which must be a reviewer cause
 * @param [order.causeKey] the order's cause key, when it carries one
 * @param agents the workspace's agents, by label and status
 * @param [registry] what this path started and has not ended
 */
export function spawnableReviewer(order: ReviewerInstanceOrder, agents: LabelledWorkspaceAgent[], registry: Record<string, StartedReviewer> = {}): ReviewerStartAnswer {
  if (!isReviewerOrder(order)) {
    return { refusal: `no reviewer spawn: "${order.session}" is not a reviewer instance for a reviewer cause` };
  }
  const holder = agents.find((a) => a.label === order.session);
  if (holder !== undefined) return { refusal: heldRefusal(order.session, holder) };
  const started = registry[order.session];
  if (started !== undefined) return { refusal: startedRefusal(order.session, started) };
  return { session: order.session };
}

function heldRefusal(session: string, holder: AgentStatusHolder): string {
  return `no reviewer spawn: a workspace labelled "${session}" already exists`
    + `${hasNoAgent(holder) ? ` and holds NO agent (${holder.status}): a fresh one can start once that workspace is closed (#2534)` : ""}`;
}

function startedRefusal(session: string, started: StartedReviewer): string {
  return `no reviewer spawn: "${session}" was started at ${new Date(started.spawnedAt).toISOString()} `
    + "and herdr does not list it now (a partial workspace list, or the instance died) -- not starting a second "
    + `under the same label; if it died, delete its key from ${REVIEWER_REGISTRY_FILE} so that a fresh one can start`;
}

/**
 * A WORKSPACE WITH NO AGENT IN IT (#2534): herdr's `unknown` is its word for a pane where no agent is detected, which
 * is what a codex that EXITED (a self-update, an OOM, a crash) leaves behind. Its label still names the instance, so
 * reading the label as presence kept the pane alive as far as #2465's count and {@link spawnableReviewer} were
 * concerned, and the pull request went unreviewed until a human closed it. `WAKEABLE` already excludes it.
 * @param agent the workspace's agent, as herdr lists it
 * @param agent.status herdr's status for the agent, `unknown` when none is detected
 */
export function hasNoAgent(agent: AgentStatusHolder) {
  return agent.status === "unknown";
}

/**
 * Is this an order a reviewer INSTANCE may be started for: a reviewer cause addressed to `reviewer-<n>`.
 * @param order the order to check
 * @param order.session the order's session, the label herdr names the pane
 * @param order.cause the order's cause, when it has one
 */
export function isReviewerOrder(order: SessionCauseOrder) {
  return reviewerInstance(order.session) !== null && REVIEWER_CAUSES.includes(String(order.cause));
}
