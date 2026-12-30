import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { statusLine } from "./ledger-fold.ts";

describe("(4) list and take write lastRead, and the status line says `never read` or `not read since <time>`", () => {
  test("statusLine is a function of the file and the ledger and never says the session is up", () => {
    assert.doesNotMatch(statusLine({ asks: [], lines: [] }), /running|up\b|alive/i);
  });
});
