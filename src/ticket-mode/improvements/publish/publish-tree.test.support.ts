/** Test support for the git of a draft: a checkout with a bare `origin`, and the candidate its patch makes. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { CRITERION_PASS } from "../candidate.test.support.ts";
import { makeCandidate } from "../candidate.ts";
import { checkoutWithOrigin } from "./publish.test.support.ts";
import type { Remade } from "./publish.types.ts";

/** A draft to commit and push, on a checkout with a bare `origin` whose `main` is the candidate's base. */
export function draftToPush() {
  const { source, origin } = checkoutWithOrigin();
  const work = temporaryDirectory("improve-draft-");
  const patch = join(work, "the.patch");
  writeFileSync(patch, CRITERION_PASS);
  const target = { source, repository: "o/atomaut", url: origin, branch: "main" };
  const made = makeCandidate({ source, patch, work });
  return { source, origin, made, target, draft: { made, target, head: "improve/a-b" } as unknown as Remade };
}
