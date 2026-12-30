/** The checks of reading a change and arming its merge. */

import type { Subject } from "../../rows-support.types.ts";
import { expect, isObject, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import { withChange } from "../probe-guards.ts";

export const MERGE_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "readChange reads a change, and answers null for one it cannot": withChange("the port's reads are not asked", ({ host, change }) => {
    const facts = host.readChange(change);
    expect(isObject(facts) && isString(facts.head) && Array.isArray(facts.checks) && Array.isArray(facts.reviews) && isObject(facts.merge), "readChange must read { ref, head, checks, reviews, merge }");
    expect(host.readChange({ host: change.host, id: "no-such-change" }) === null, "readChange must answer null for a change it cannot read");
  }),
  "armMerge arms the merge and says it is armed": withChange("the merge is not armed", ({ host, change }) => {
    expect(host.armMerge(change) === true, "armMerge must answer true once the merge is armed");
  }),
};
