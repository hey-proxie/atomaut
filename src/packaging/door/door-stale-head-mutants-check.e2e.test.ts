/** The mutants of the stale-head check itself (a11ign/agent-org#3640): see `door-refuses-stale-head.e2e.test.ts` for the incident and `../door-stale-head/stale-head-cases-fixture.ts` for the cases. */
import { test } from "node:test";

import { assertMutantsBreakTheirCases, NEEDS_JQ, STALE_HEAD_MUTANTS } from "../door-stale-head/stale-head-cases-fixture.ts";

test("each mutant breaks exactly the cases that guard its place, and the cases pass on the real door", { skip: NEEDS_JQ }, () => {
  assertMutantsBreakTheirCases(STALE_HEAD_MUTANTS);
});
