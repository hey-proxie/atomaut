import assert from "node:assert/strict";
import { test } from "node:test";

import { detectUncleanBoot } from "./boot-detection.ts";

test("an unclean boot is detected from journald alone or from a new pstore record, and a pstore record already seen is not a new crash", () => {
  assert.equal(detectUncleanBoot({ pstoreIds: [], seen: new Set(), journalText: "x uncleanly shut down y" }).unclean, true);
  assert.equal(detectUncleanBoot({ pstoreIds: ["1"], seen: new Set(), journalText: "" }).unclean, true);
  assert.equal(detectUncleanBoot({ pstoreIds: ["1"], seen: new Set(["1"]), journalText: "" }).unclean, false);
});
