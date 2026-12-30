/** Tests of `row-read.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { held, refusal,REPO, ROW } from "../../../packaging/row-claim-reads/row-claim-rest-read.test.support.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { fetchLabels } from "../../../row-claim-program.ts";

afterEach(() => forgetActivation());

test("#1302 (2) a REST row maps to the IssueClaim: labels, title, number, and the state in the upper case callers read", () => {
  held({ state: "CLOSED", labels: ["in-progress", "started"] });
  assert.deepEqual(fetchLabels(ROW, { repo: REPO }), { number: ROW, title: "A row", labels: ["in-progress", "started"], state: "CLOSED" });
  held({ state: "OPEN", labels: [] });
  assert.equal(fetchLabels(ROW, { repo: REPO }).state, "OPEN");
});

test("#1302 (4) a failed REST read refuses to guess: it throws `could not read issue`, and says what gh said", () => {
  const world = held();
  world.failures.set("readRestRow", refusal("gh: API rate limit exceeded for user ID 328832207."));
  assert.throws(() => fetchLabels(ROW, { repo: REPO }), (error: Error) => {
    assert.match(error.message, /could not read issue #1302 from a11ign\/agent-org -- refusing to guess/);
    assert.match(error.message, /\(api-pool-exhausted; gh said: gh: API rate limit exceeded/);
    return true;
  });
});

test("#1302 (5) a non-JSON or shapeless REST answer refuses to guess and throws, and names no empty label list", () => {
  const world = held();
  world.claim.unreadable.set(ROW, "row-claim: gh's response for issue #1302 was not JSON -- refusing to guess. First 200 chars: <html>502</html>");
  assert.throws(() => fetchLabels(ROW, { repo: REPO }), /was not JSON -- refusing to guess/);
  world.claim.unreadable.set(ROW, "row-claim: gh's response for issue #1302 is missing number/title/labels -- refusing to guess. Got: {}");
  assert.throws(() => fetchLabels(ROW, { repo: REPO }), /is missing number\/title\/labels/);
});
