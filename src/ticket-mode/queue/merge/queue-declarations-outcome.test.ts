/** HEY-530: a declaration the outcome's words decided records no overruling of that outcome. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { PullDeclared } from "../../board-view/pull-requests/pull-declared.types.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { recordDeclared } from "./queue-declarations.ts";
import type { RecordedDeclaration } from "./queue-declarations.types.ts";

const DECLARED: PullDeclared = { kind: "partial", remains: "step 3 of 4 finished: the run's outcome says so", urls: ["https://github.com/o/r/pull/1"] };
const FINISHED = { ticket: { key: "A-1" }, phase: "finished", partial: "step 2 of 4" };

const overruledBy = (given: Readonly<Pick<RecordedDeclaration, "isFromOutcome">>) => {
  const queue = { entries: [FINISHED as Entry] } as unknown as Queue;
  return recordDeclared(queue, "A-1", { declared: DECLARED, closing: "Closes", ...given }).entries[0].partialOverruled;
};

test("HEY-530: an outcome that decided the declaration is not recorded as overruled by it, where one that did not is", () => {
  assert.notEqual(overruledBy({}), undefined);
  assert.equal(overruledBy({ isFromOutcome: true }), undefined);
});
