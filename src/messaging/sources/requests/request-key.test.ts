import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { REPO } from "../requests-fixture.ts";
import { parseRequestKey, requestKey } from "./request-key.ts";

describe("keys", () => {
  test("requestKey and parseRequestKey round-trip, and refuse a key that is not a request's", () => {
    assert.equal(requestKey(REPO, 2885), "request:a11ign/a11ign#2885");
    assert.deepEqual(parseRequestKey("request:a11ign/a11ign#2885"), { repo: REPO, number: 2885 });
    for (const other of ["incident:trunk-red", "summary:2026-10-02", "request:a11ign/a11ign#", "request:#4", "digest:2026-10-02T09:00:00Z"]) {
      assert.equal(parseRequestKey(other), null, other);
    }
  });
});
