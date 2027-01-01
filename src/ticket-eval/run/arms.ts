/**
 * The two versions of atomaut under test, each in a checkout of its own, kept apart from the target repository's revision, which is the same in both.
 */
import { existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { cloneAt } from "../../run-eval/sandbox.ts";
import type { Git } from "../../run-eval/sandbox.types.ts";
import type { Revision } from "../results.types.ts";
import type { Arm, ArmCheckout } from "./run.types.ts";

/** The program of a checkout that writes that version's brief. A version without it cannot be driven, and is never patched: a patched baseline is not the baseline. */
export const ARM_ENTRY = "src/ticket-eval/run/arm-brief.ts";

/** What `ref` names in the checkout `repository`, asked of git through `run`, with a null `sha` for no commit. */
export function revisionOf(run: Git, repository: string, ref: string): Revision {
  try {
    return { ref, sha: run(["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`], repository).trim() };
  } catch {
    return { ref, sha: null };
  }
}

/**
 * The checkout of `revision`, read from `repository`, under `folder`, reading the dependencies at `modules`, or why it cannot be driven. `run` runs git.
 */
export function checkoutArm(run: Git, { repository, revision, folder, modules }: ArmCheckout): Arm {
  const { ref, sha } = revision;
  if (sha === null) return { revision, checkout: null, unusable: { outcome: "missing-revision", reason: `${ref} names no commit` } };
  const checkout = join(folder, "checkout");
  cloneAt(run, { source: repository, sha, origin: join(folder, "origin.git"), clone: checkout });
  if (!existsSync(join(checkout, ARM_ENTRY))) return { revision, checkout: null, unusable: { outcome: "not-started", reason: `${ref} is too old to be driven: it has no ${ARM_ENTRY}` } };
  if (existsSync(modules)) symlinkSync(modules, join(checkout, "node_modules"));
  return { revision, checkout, unusable: null };
}
