// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions; nothing is read or run
/**
 * HEY-265: held filings are filed released first, then by severity, then the oldest first
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inDrainOrder, mostSerious } from "./drain-order.ts";
import type { Drainable, NamedFiling } from "./drain-order.types.ts";

const filing = (name: string, since: number, over: Partial<Drainable> = {}) => ({ name, since, released: false, ...over });
const namesOf = (filings: readonly NamedFiling[]): string[] => filings.map(({ name }) => name);

test("HEY-265: released, then defect and silent failure as one tier by age, then unmarked, follow-up and docs", () => {
  const filings = [filing("docs", 1, { severity: "docs" }), filing("follow-up", 2, { severity: "follow-up" }), filing("unmarked", 3), filing("new defect", 9, { severity: "defect" }),
    filing("silent failure", 8, { severity: "silent-failure" }), filing("released docs", 10, { severity: "docs", released: true })];
  assert.deepEqual(namesOf(inDrainOrder(filings)), ["released docs", "silent failure", "new defect", "unmarked", "follow-up", "docs"]);
});

test("HEY-265: within a tier the oldest is first, and equals keep their order", () => {
  const ordered = inDrainOrder([filing("b", 2), filing("a", 1), filing("c", 2)]);
  assert.deepEqual(namesOf(ordered), ["a", "b", "c"]);
});

test("HEY-265: a group is as serious as its most serious member, an unmarked one above docs", () => {
  assert.equal(mostSerious(["docs", "defect", undefined]), "defect");
  assert.equal(mostSerious(["docs", undefined]), undefined);
  assert.equal(mostSerious(["docs", "follow-up"]), "follow-up");
});
