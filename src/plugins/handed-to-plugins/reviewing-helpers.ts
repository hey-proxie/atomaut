// @ts-check
/**
 * What core hands a reviewer plugin on a board (A11-161).
 *
 * A PLUGIN IMPORTS CORE'S TYPES ONLY (ADR 0001), so the gate the reviewer drives reaches it through `deps.reviewing`: THE GATE STAYS CORE'S, shared with the org's own reviewer (`ticket-mode/reviewer-gate/`,
 * `review-trust.ts`, `project-config.ts`, the door path and `host-config.ts`), and `reviewing-gate.ts` hands its loader over. A board adds its collaborators and the functions the atomic reviewer called directly
 * before it moved (the seat names, the herdr listing, the claim protocol, the verdict reader), as the modules' own. They are held to `ReviewerBoard`'s signatures where they are assigned below.
 */
import { firstLine, herdrRunAsync, readAgents, readAgentsAsync } from "../../agents/herdr-agents.ts";
import { herdrAgentName } from "../../herdr-agents/agent-start.ts";
import { cloneKeys } from "../../herdr-agents/derived-name.ts";
import { ORG_SESSION } from "../../herdr-agents/org-session.ts";
import { cloneOfRepository, repositoryOfClone } from "../../project/declared-clone.ts";
import { reviewerInstance } from "../../review/review-attribution/reviewer-instance.ts";
import { reviewerSeat } from "../../review/review-attribution/seat-names.ts";
import { headMatches, reviewVerdict } from "../../review/review-verdict.ts";
import { readDialogLines } from "../../sessions/pane-dialog-read.ts";
import { isReviewerAuthor } from "../../ticket-mode/reviewer-port/reviewer-port.ts";
import { keptOriginOf } from "../../ticket-mode/reviewer-port/reviewer-port/clone-repositories.ts";
import { claimHead, othersSeenIn, releasedDescriptionOf, REVIEW_LEASE_MS } from "../../ticket-port/review-claim.ts";
import type { Active } from "../active.types.ts";
import type { ReviewerBoard, ReviewerHelpers } from "../manifest/reviewer.types.ts";
import { gateHelpers } from "./reviewing-gate.ts";
import type { BoardCollaborators, ReviewingBeforeActivation } from "./reviewing-helpers.types.ts";


/**
 * The helpers a reviewer plugin is given on a board: the gate's, and the board's collaborators with the functions the reviewer calls. The instances
 * seen are one record for the board's life: a caller that keeps none (a test) gets its own.
 * @param collaborators What the board names of itself, with the functions the reviewer calls added on top.
 */
export const reviewingHelpers = (collaborators: BoardCollaborators): ReviewerHelpers => {
  const seen = collaborators.seen ?? new Map<string, number>();
  return {
    ...gateHelpers(),
    board: () => boardOf(collaborators, seen),
  };
};

/** The reads of herdr a reviewer plugin is given. The plugin contract passes `run` first and the options second. */
const HERDR_HELPERS: ReviewerBoard["herdr"] = {
  ORG_SESSION, firstLine, agentName: herdrAgentName, readDialogLines,
  readAgents: (run, options) => readAgents({ run, ...options }),
  readAgentsAsync: (run, options) => readAgentsAsync({ run, ...options }),
};

/**
 * The board a reviewer plugin reads through. `runAsync` is core's own `herdr` unless a board gives one (a test does): `server.ts` and
 * `review-command.ts` name `run` alone.
 * @param collaborators What the board names of itself.
 * @param seen The instances seen, shared by every call of the board.
 */
function boardOf(collaborators: BoardCollaborators, seen: Map<string, number>): ReviewerBoard {
  return {
    ...collaborators,
    ...cloneReadsOf(collaborators),
    runAsync: collaborators.runAsync ?? ((commandArguments) => herdrRunAsync(commandArguments)),
    seen,
    attribution: { reviewerInstance, reviewerSeat, cloneKeys },
    herdr: HERDR_HELPERS,
    claims: { REVIEW_LEASE_MS, claimHead, othersSeenIn, releasedDescriptionOf },
    verdict: { headMatches, reviewVerdict, isReviewerAuthor },
  };
}

/**
 * What a reviewer finds a clone by (HEY-706): its `origin`, from the answers the board's sweeps keep unless a collaborator names another reader. The clones are read when asked, so a change of them is seen.
 * @param collaborators What the board names of itself.
 * @param collaborators.clones the host's clones
 * @param collaborators.originOf the reader of a clone's origin
 */
function cloneReadsOf({ clones, originOf = keptOriginOf }: BoardCollaborators): Pick<ReviewerBoard, "originOf" | "cloneOf" | "repositoryOf"> {
  return {
    originOf,
    cloneOf: (repository, reads) => cloneOfRepository(clones, repository, { ...reads, remote: originOf }),
    repositoryOf: (key, { code }) => repositoryOfClone(key, clones[key], { code, remote: originOf }),
  };
}

/**
 * The helpers of a board whose code host is not activated yet: the reviewer plugin is built DURING activation, with these helpers, and reads every pull request through the code host that same activation
 * makes. So the code host is asked when it is used, and `activated` is how the board hands the activation over once it exists.
 * @param collaborators What the board names of itself, without the code host, which is asked for when it is used.
 */
export function reviewingBeforeActivation(collaborators: Omit<BoardCollaborators, "codeHost">): ReviewingBeforeActivation {
  let activation: Pick<Active, "codeHost"> | undefined;
  const codeHost = () => {
    if (activation === undefined) throw new Error("the reviewer asked for the code host before the plugins were activated");
    return activation.codeHost();
  };
  return { reviewing: reviewingHelpers({ ...collaborators, codeHost }), activated: (active) => { activation = active; } };
}
