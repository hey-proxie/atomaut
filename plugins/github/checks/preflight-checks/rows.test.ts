import assert from "node:assert/strict";
import { test } from "node:test";

import type { AsyncGh } from "../../index.types.ts";
import { NeedsPersonError, refusalIsAPersons } from "./rows.ts";

test("a permission GitHub refuses is a person's to grant, and carries the refusal behind it", async () => {
  const refusal = new Error("Resource not accessible by integration");
  const gh: AsyncGh = () => Promise.reject(refusal);
  await assert.rejects(refusalIsAPersons({ gh, mayCreate: false, grant: "grant it" }, () => gh([])), (error: unknown) => {
    assert.ok(error instanceof NeedsPersonError);
    assert.deepEqual([error.name, error.message, error.cause], ["NeedsPersonError", "GitHub refused (Resource not accessible by integration): grant it", refusal]);
    return true;
  });
});
