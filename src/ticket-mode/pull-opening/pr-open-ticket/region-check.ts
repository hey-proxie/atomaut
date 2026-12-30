// @ts-check
/** The diff's changed paths checked against the Region the ticket declares. */

import { regionPassLine,regionRefusalText, regionScopeOf, standingAgainstRegion } from "../../../pulls/pr-open-region.ts";
import { readTreeRoot } from "../../../region-paths/tree-root.ts";
import { declaredRegionFiles } from "../../../specs/region-paths.ts";
import { stepRegionName,stepRegionOf } from "../../plan-claims/step-region.ts";
import type { GitSync } from "../index.types.ts";
import type { StepVerdict,TicketContext } from "../pr-open-ticket.types.ts";
import type { DiffNames, RegionCheckInputs, RegionVerdictInputs } from "./region-check.types.ts";

/**
 * The first line of an error, as the refusals print it.
 * @param error the thrown value
 */
const firstLine = (error: unknown): string => (Error.isError(error) ? error.message : String(error)).split("\n", 1)[0];

/**
 * THE REGION (#2417's rule, for a ticket): the Region the ticket's description and plan files declare, read through `declaredRegionFiles`, then each
 * changed path checked against it. A bare entry is this tree's, and a `<repo>:` entry is that repository's; an `Outside-Region:` line clears a path
 * for this tree only in the same way. A ticket with no Region section is not checked, and says so.
 * A plan step's pull request is checked against that step's paths (`stepRegionOf`, HEY-527).
 * The owner check refused a tree with no key before this runs, so the empty key is never read as a repository.
 * @param body the ticket run's body, whose `Outside-Region:` lines clear paths
 * @param ticket the ticket run whose description and plan files declare the Region
 * @param deps the git reads the check uses
 * @param deps.git runs `git` in the tree
 * @param deps.base the `origin/<base>` the diff is read against
 * @param deps.rootFiles the files at the root of the tree, when the caller has listed them
 */
export function regionCheck(body: string, ticket: TicketContext, { git, base, rootFiles }: RegionCheckInputs): StepVerdict {
  const { regionText, step } = stepRegionOf(body, ticket.regionText, ticket.stepPaths);
  const declared = declaredRegionFiles(regionText, readTreeRoot(git, ["HEAD", base], rootFiles));
  if (declared === null) return { refusal: null, note: "REGION: not checked -- the ticket has no Region section" };
  const scope = regionScopeOf(ticket.treeKey ?? "", declared, body);
  const diff = readDiffNames(git, base);
  if (!diff.ok) return { refusal: `pr-open: REFUSED -- could not read the diff ${base}...HEAD (${diff.why}), so ${ticket.key}'s Region cannot be checked. `
      + "Nothing was sent to GitHub (A11-74).", note: null };
  const from = step === null ? ticket.regionFrom : stepRegionName(step);
  return regionVerdict({ ticket, from, base, declared, scope, changed: diff.files });
}

function readDiffNames(git: GitSync, base: string): DiffNames {
  try {
    return { ok: true, files: git(["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`]).split("\0").filter(Boolean) };
  } catch (error) {
    return { ok: false, why: firstLine(error) };
  }
}

function regionVerdict({ ticket, from, base, declared, scope, changed }: RegionVerdictInputs): StepVerdict {
  const standing = changed.map((file) => standingAgainstRegion(file, { region: scope.region, declared: scope.escaped, treeKey: scope.tree }));
  const outside = changed.filter((_file, index) => standing[index] === "outside");
  if (outside.length > 0) {
    return { refusal: `${regionRefusalText({ rows: ticket.key, outside, region: declared, base, malformed: scope.malformed })}\nThe Region is read from ${from}.`, note: null };
  }
  return { refusal: null, note: `${regionPassLine({ rows: ticket.key, changed, standing, base })} The Region is read from ${from}.` };
}
