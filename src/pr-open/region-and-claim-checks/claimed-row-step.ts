/**
 * The claimed-row check (agent-org#744) that `pr-open` runs before a body is sent: a claimed row's own pull request cannot declare `Closes: none`.
 */
import { extractClosesDeclaration } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { claimedBranchReport } from "../../closes-mismatch/claimed-branch-check.ts";
import type { ClaimedBranchReport } from "../../closes-mismatch-check.types.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { REPO } from "../../project/project-identity.ts";
import { EXIT_NOTHING_SENT } from "../exit-codes.ts";
import { defaultGit } from "../git-and-row-reads.ts";
import type { CommandRead } from "../index.types.ts";
import { flagAfter } from "../invocation-arguments.ts";
import { originRepositoryOf } from "./checkout-repository.ts";
import type { ClaimedRowStepDependencies, ReportLines } from "./claimed-row-step.types.ts";

/**
 * agent-org#744: A PULL REQUEST ON A CLAIMED ROW'S BRANCH CANNOT DECLARE `Closes: none`, AND THE AUTHOR IS TOLD HERE. `closes-mismatch-check.ts`
 * refuses it in CI, after the pull request exists and after the worker has moved on; three rows (agent-org#475 and #560, a11ign#4874) stayed
 * open with a worker holding the claim because the refusal was never reached for a pull request in another tracker. This is the same
 * comparison (`claimedBranchReport`, the head ref against every declared tracker's `Claimed-branch:` records), run before anything is sent.
 *
 * ONLY A MATCH REFUSES. A tracker that cannot be read is printed as `UNCHECKED` and goes on: CI asks again, and a GitHub blip must not stop
 * a pull request that finishes no row. A body that is not `Closes: none` is not asked (no read is made for it), and so is a pull request on
 * a branch no claim names, which passes with `Closes: none -- <reason>` as before. OFF when no `claimedRows` is wired, which is every direct
 * caller of `main` and none of the shipped CLI (the entry block wires it, as `regionStep`'s `rowBody` is).
 * An unreadable branch is reported as unchecked by the comparison, not refused.
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 * @param dependencies the checkout's git reader, the project's code repositories, the claimed rows reader, and the output seams
 * @param dependencies.git runs one git command
 * @param dependencies.code the project's code repositories
 * @param dependencies.claimedRows lists the rows claimed on a branch, per repository
 * @param dependencies.out prints a note
 * @param dependencies.err prints a refusal
 * @returns EXIT_NOTHING_SENT for a refusal, else null
 */
export function claimedRowStep(body: string, rest: string[], { git = defaultGit, code, claimedRows, out, err }: ClaimedRowStepDependencies): number | null {
  if (!claimedRows) return null;
  const declaration = extractClosesDeclaration(body);
  if (declaration.kind !== "none") return null;
  const branch = branchOfHead(rest, git);
  const head = branch ? { branch, fork: false } : null;
  const prRepository = flagAfter(rest, "--repo") ?? originRepositoryOf(git, code ?? homeProjectDeclaration().code) ?? REPO;
  return claimedReportStep(claimedBranchReport(declaration, head, { rows: claimedRows(prRepository), prRepo: prRepository }), { out, err });
}

function branchOfHead(rest: string[], git: CommandRead): string | null {
  let branch = flagAfter(rest, "--head");
  if (branch === null) {
    try {
      branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    } catch (error) {
      void error;
    }
  }
  return branch;
}

function claimedReportStep(report: ClaimedBranchReport, { out, err }: ReportLines): number | null {
  if (report.ok === null) {
    out(`pr-open: UNCHECKED -- the claimed-row comparison for \`Closes: none\` was skipped: ${report.reason}. CI asks again.\n`);
    return null;
  }
  if (report.ok) return null;
  err(`pr-open: REFUSED -- a claimed row's own pull request cannot declare \`Closes: none\`, because the merge is what closes the row:\n`
    + `${report.reasons.map((reason) => `  ${reason}`).join("\n")}\nNothing was sent (agent-org#744).\n`);
  return EXIT_NOTHING_SENT;
}
