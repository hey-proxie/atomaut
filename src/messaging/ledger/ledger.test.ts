/** A delivery line holds `null` for what the send gave none of, as the lines in the ledgers on disk do. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { deliveryLine, STATUS } from "./ledger.ts";

test("a delivery line written with no message id and no error says `null` for both", () => {
  const line = deliveryLine({ key: "k", provider: "fake", status: STATUS.sent });
  assert.equal(JSON.stringify(line), `{"key":"k","provider":"fake","status":"${STATUS.sent}","providerMessageId":null,"error":null}`);
});
