/** Tests of `row-read.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { ghThatRefuses, RATE,refusalOf } from "../../../packaging/row-claim-refusals/row-claim-refusal-cause.test.support.ts";
import { forgetActivation } from "../../../plugins/active.ts";

afterEach(() => forgetActivation());

test("POSITIVE CONTROL: a refused read says what gh said, on the refusal's first line", () => {
  const refusal = refusalOf(ghThatRefuses(RATE));
  const first = refusal.split("\n", 1)[0];
  assert.match(first, /rate limit/, refusal);
  assert.match(first, /gh said: GraphQL: API rate limit already exceeded/, refusal);
});
