// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- it calls a pure function
import { test } from "node:test";
import assert from "node:assert/strict";
import { standingFolderChecks } from "./folder-rows.ts";

test("HEY-364: doctor warns of each pair of folders that both stand, names both, and repairs nothing", () => {
  const [row, ...rest] = standingFolderChecks({ standingFolders: () => [{ what: "state directory", old: "/h/.local/state/agent-org", next: "/h/.local/state/atomaut" }] });
  assert.deepEqual(rest, []);
  assert.deepEqual([row.ok, row.warning, row.repair], [true, true, undefined]);
  assert.equal(row.detail, "/h/.local/state/agent-org and /h/.local/state/atomaut are both there, so it was not moved");
  assert.match(row.fix ?? "", /^compare \/h\/\.local\/state\/agent-org with \/h\/\.local\/state\/atomaut/);
  assert.deepEqual(standingFolderChecks({ standingFolders: () => [] }), []);
});
