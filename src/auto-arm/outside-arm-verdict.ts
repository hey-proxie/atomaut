/**
 * What the outside home decides for one open pull request, from its policy fields and its armed state: a pure rule, with no read and no write.
 */
import { armDecision } from "../pulls/arm-pr.ts";

/**
 * What a pull request is to the armer that runs beside the project's own arming job. `labels` are names or `{ name }` objects (`gh pr list --json labels` gives the second); `armed` is {@link armedFromApi}'s answer, read apart because `gh pr list` has no merge-queue field.
 */
export type OutsideArmPr = { number: number; state?: string; isDraft?: boolean; baseRefName?: string; isCrossRepository?: boolean; reviewDecision?: string | null; labels?: Array<string | { name: string; }>; };
export type OutsideArmVerdict = { act: "arm" | "ready-and-arm" | "leave"; why: string; };

/**
 * PURE. What the home does with one pull request, on the refusals of the project's `arm` and `arm-approved` jobs: not open, not against `main`, a head in a fork, held, already armed (the second actor finds the work done and does nothing), and a draft is armed only when an approving review marks it ready first (`arm-approved`). A field the read did not carry is a refusal, never a pass: absence is not proof that the head is the repository's own. The order is `arm-approved`'s, so a line in a log says the same thing from either actor.
 * An unread label list is not an unheld one, so the pass says so before any write.
 * @param pr the pull request, as the policy read gives it
 * @param armed whether it is armed, or `null` when that was not read
 */
export function outsideArmVerdict(pr: OutsideArmPr, armed: boolean | null): OutsideArmVerdict {
  if (!Array.isArray(pr.labels)) return { act: "leave", why: "its labels were not read" };
  const labels = pr.labels.map((label) => (typeof label === "string" ? label : label.name));
  return refusalOfPull(pr, labels, armed) ?? readyOrArmVerdict(pr);
}

function refusalOfPull(pr: OutsideArmPr, labels: string[], armed: boolean | null): OutsideArmVerdict | null {
  if (pr.state !== undefined && pr.state !== "OPEN") return { act: "leave", why: `the pull request is ${pr.state}` };
  if (pr.baseRefName !== "main") return { act: "leave", why: `its base is ${pr.baseRefName ?? "unread"}, not main` };
  if (pr.isCrossRepository !== false) return { act: "leave", why: pr.isCrossRepository === true ? "its head is in a fork" : "whether its head is in a fork was not read" };
  const hold = armDecision(labels);
  if (!hold.arm) return { act: "leave", why: hold.reason };
  if (armed === null) return { act: "leave", why: "whether it is armed was not read" };
  if (armed) return { act: "leave", why: "already armed" };
  return null;
}

function readyOrArmVerdict(pr: OutsideArmPr): OutsideArmVerdict {
  if (pr.isDraft !== true) return { act: "arm", why: "open, unheld, against main and not armed" };
  return pr.reviewDecision === "APPROVED"
    ? { act: "ready-and-arm", why: "an approved draft: ready it, then arm" }
    : { act: "leave", why: `a draft that is not approved (reviewDecision ${pr.reviewDecision || "empty"})` };
}
