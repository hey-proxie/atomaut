import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseChairmanOptions } from "../sources/requests/options-block.ts";
import { optionData, parseButtonData } from "./button-data.ts";

describe("a button's callback_data is a closed vocabulary", () => {
  test("the option-id shape is the one a brief's options block accepts: they cannot drift, because this module cannot import it", () => {
    const ids = ["A", "B", "a-1", "x_y", "0", "A".repeat(16), "A".repeat(17), "", "a b", "a;b", "é", "a.b"];
    for (const id of ids) {
      const isParsedByBrief = parseChairmanOptions(`<!-- chairman-options: ${id}=label -->`).options.length === 1;
      assert.equal(parseButtonData(optionData(id)).kind !== "unknown", isParsedByBrief, JSON.stringify(id));
    }
  });
});
