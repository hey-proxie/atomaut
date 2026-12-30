/** The mutants of reading the commit a review or a verdict line names, and the repository (a11ign/agent-org#3640): see `door-refuses-stale-head.e2e.test.ts` for the incident and `../door-stale-head/stale-head-cases-fixture.ts` for the cases. */
import { test } from "node:test";

import { NEEDS_JQ } from "../door-stale-head/stale-head-cases-fixture.ts";
import { assertMutantsBreakTheirCases, READING_MUTANTS } from "../door-stale-head/stale-head-cases-fixture/mutants-fixture.ts";

test("each mutant breaks exactly the cases that guard its place, and the cases pass on the real door", { skip: NEEDS_JQ }, () => {
  assertMutantsBreakTheirCases(READING_MUTANTS);
});
