import assert from "node:assert/strict";
import { test } from "node:test";

import { FOLDER, TREE } from "../pr-open-ticket-fixture.ts";
import { treeKeyUnder } from "./run-context.ts";

test("A11-74: a tree is a ticket's repository when it is directly under the ticket's folder, and nothing else", () => {
  assert.equal(treeKeyUnder(FOLDER, TREE), "agent-org");
  assert.equal(treeKeyUnder(FOLDER, FOLDER), null, "the folder itself is no repository");
  assert.equal(treeKeyUnder(FOLDER, `${TREE}/src`), null, "a subfolder of a checkout is not a tree of its own");
  assert.equal(treeKeyUnder(FOLDER, "/elsewhere/agent-org"), null);
});
