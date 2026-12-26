// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import "../host-units-project.ts";
import { SHIPPED_DIR } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { LEADS_LIST_TEXT } from "./gh-wrapper-routing.test.support.ts";

/**
 * The ids on a list file's own lines: not comments, not blanks.
 *
 * @param text the text of the list file
 */
const listedIds = (text: string) => text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));

test("#2332: the leads list renders EXACTLY the declared decision-holders, each with its role, and no exception", () => {
  const text = LEADS_LIST_TEXT;
  assert.deepEqual(listedIds(text), ["w6", "w2", "w5"], "every declared workspace, in the order declared, and no other");
  for (const [id, role] of [["w6", "ceo"], ["w2", "product-manager"], ["w5", "orchestrator"]]) {
    assert.match(text, new RegExp(String.raw`^# ${id} ${role}\n${id}$`, "m"), `${id} carries its role on the line above it`);
  }
  assert.doesNotMatch(text, /TEMPORARY/i,
    "there is no exception any more (#2333): nothing on this list is waiting to be removed");
  assert.ok(!existsSync(join(SHIPPED_DIR, "gh-human-account-workspaces.txt")), "and the human list is gone from the tree");
});
