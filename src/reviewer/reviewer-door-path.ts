import { join } from "node:path";
import { homeHostConfig } from "../host/host-config.ts";
import type { HostConfig } from "../host/host-config.types.ts";
import type { ReviewerDoorPathOptions } from "./reviewer-door-path.types.ts";

/**
 * Where the door RUNS from: `$A11Y_REVIEWER_BIN` else `<home>/reviewer/bin`, the installer's own default, which a test reads out of
 * the script. The directory the reviewers' execpolicy names. `host-units.ts` re-exports this, so its callers are unchanged.
 * This is where the verdict door RUNS from (a11ign/agent-org#1311). The module is a leaf: it imports the host declaration and nothing
 * that reads git history, so the gate's import closure (`review-trust.ts`, `work-gate/pr-orders.ts`, `wake.ts`) can name the door
 * without `host-units.ts`, which reads history (`git log --all`) and is refused on that closure by the history ratchet (#2174).
 * @param [dependencies]
 * @param dependencies.host the HostConfig
 * @param dependencies.reviewerBin the string
 */
export function reviewerDoorPath(dependencies: ReviewerDoorPathOptions = {}) {
  const bin = dependencies.reviewerBin ?? process.env.A11Y_REVIEWER_BIN ?? join((dependencies.host ?? homeHostConfig()).home, "reviewer", "bin");
  return join(bin, "pr-review-verdict");
}
