import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

import { ghSaid } from "../../row-claim/claim-record-reading.ts";

test("the error a failed `gh` child really throws carries its stderr where the refusal reads it, under a `Command failed: ` first line", () => {
  assert.throws(() => execFileSync("sh", ["-c", "echo 'GraphQL: API rate limit already exceeded' >&2; exit 1"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), (error: Error) => {
    assert.match(error.message, /^Command failed: /);
    assert.equal(ghSaid(error), " (api-pool-exhausted; gh said: GraphQL: API rate limit already exceeded)");
    return true;
  });
});
