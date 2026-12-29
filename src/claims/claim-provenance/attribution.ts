/** What a row with no claim event can be said to be, given its closing pull request. PURE. */
import type { Attribution, ClosingPr } from "../claim-provenance.types.ts";

/**
 * Pure: what a row with no claim event can honestly be said to be, given its closing pull request.
 * The middle verdict is the point: a row closed by a merged PR that names the work is not a finding, and calling it undeclared would put shipped work beside a row whose history cannot be rebuilt.
 * - `worker`: a PR opened after ARM_LABELS_FROM that carries a session:* label names the worker.
 * - `work`: a PR opened before that cutoff names the work and not the worker, and no PR carried a label then, so its absence says nothing about the process.
 * - `undeclared`: no merged closing PR, so nothing declared the work; or a PR after the cutoff with no session label, which means the row was never claimed through row-claim.
 * A row reaches this function only with no claim event, so arm-pr never copied a session label onto its PR; after the cutoff, no label is what every such PR looks like.
 * It is a verdict rather than a boolean, because a boolean put the middle case beside the undeclared one, and the record gaps stayed in the finding forever.
 * The date is compared with the PR's createdAt rather than when its label was applied, which under-attributes a PR opened before the cutoff and armed after it; that is deliberate, since a missed attribution is a row a person looks at.
 * @param pr the closing pull request, or null when nothing closed the row
 */
export function attributionFor(pr: ClosingPr | null): Attribution {
  if (pr === null || !pr.merged) return unmergedAttribution();
  if (pr.createdAt < ARM_LABELS_FROM) return beforeArmAttribution(pr);
  if (pr.sessionLabels.length === 0) return unlabelledAttribution(pr);
  return armedAttribution(pr);
}

function unmergedAttribution(): Attribution {
  return { verdict: "undeclared", line: "no session ever claimed this row and no merged pull request "
    + "declared it -- the work landed with nothing recording who did it" };
}

function beforeArmAttribution(pr: ClosingPr): Attribution {
  return { verdict: "work", line: `closed by merged PR #${pr.number} (${pr.headRefName}) -- that names `
    + `the WORK, not the worker; PRs before ${ARM_LABELS_FROM} carry no session label (#839)` };
}

function unlabelledAttribution(pr: ClosingPr): Attribution {
  return { verdict: "undeclared", line: `closed by merged PR #${pr.number} (${pr.headRefName}), opened `
    + `after #839 and carrying no session label -- the row was never claimed through row-claim` };
}

function armedAttribution(pr: ClosingPr): Attribution {
  return { verdict: "worker", line: `closed by merged PR #${pr.number} `
    + `(${pr.headRefName}), armed with ${pr.sessionLabels.join(", ")}` };
}

/**
 * The instant the closing pull requests began to carry their worker: a boundary in time, not a tuning value.
 * arm-pr copies the row's session label onto the PR from this instant, and before it no merged PR carried labels, so a rule reading a PR's session label earlier never fires.
 */
export const ARM_LABELS_FROM = "2026-09-09T17:11:53Z";
