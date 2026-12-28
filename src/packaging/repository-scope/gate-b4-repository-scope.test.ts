/**
 * #3095: THE GATE'S B4 PRE-FILTER COMPARES A ROW WITH THE OPEN PULL REQUESTS OF EVERY DECLARED CODE REPOSITORY, AS THE CLAIM DOES.
 *
 * `row-claim` and the spawn check read `lookupOpenPrFiles`, which maps over `homeProjectDeclaration().code` (#2617). The gate read only the
 * scope's own repository, so a row overlapping a pull request in `a11ign/agent-org` was never shelved: offered every tick, refused by the
 * spawn check every tick, and counted as idle time (99 of the 346 `ready-row-unclaimed` lines of 2026-10-02 -- the daily retrospective's
 * measurement, not this file's). A gate that offers what the claim refuses produces an order per tick that cannot be delivered.
 *
 * THE POPULATION IS THE DECLARATION'S, not a list typed here: one pull request and one Ready row per declared code repository, so a third
 * repository is covered the day it is declared. POSITIVE CONTROLS, each named where it is asserted:
 *   - the population holds a KEYED repository (otherwise "for each" would be the primary alone, the defect's own blind spot);
 *   - a row overlapping nothing IS offered, so "shelved" is not what this harness says of every row;
 *   - a row overlapping a PR in the scope's OWN repository is shelved by a refusal that does not name a repository, as before.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import type { Code } from "./gate-b4-repository-scope.types.ts";

const DECLARED_CODE: readonly Code[] = homeProjectDeclaration().code;
afterEach(() => forgetActivation());

test("the population is the declaration's, and POSITIVE CONTROL: it holds a repository besides the primary's", () => {
  assert.ok(DECLARED_CODE.length >= 2, "with one declared repository 'every declared repository' is the scope's own, and this file would prove nothing");
  assert.ok(DECLARED_CODE.some((code) => code.key !== ""), "a KEYED repository is the pair the gate was blind to");
});
