/**
 * What `capture` makes of a refused file read on a real host: only a file that is not there is no file.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { orNone } from "./host.ts";

/** A read that `gh` refuses with `message` in the error, and `stderr` on its error stream when given. */
const refusedWith = (message: string, stderr?: string) => (): string => {
  throw Object.assign(new Error(message), stderr === undefined ? {} : { stderr });
};

test("a file that is not there is null, said on the error stream or in the message, and a file that is there is read", () => {
  assert.equal(orNone(() => "text"), "text");
  assert.equal(orNone(refusedWith("failed", "gh: Not Found (HTTP 404)")), null);
  assert.equal(orNone(refusedWith("gh: Not Found (HTTP 404)")), null);
});

test("any other refusal is thrown on, so a read that failed is never taken for a missing file", () => {
  assert.throws(() => orNone(refusedWith("failed", "HTTP 502")), /failed/);
  assert.throws(() => orNone(refusedWith("rate limited")), /rate limited/);
});
