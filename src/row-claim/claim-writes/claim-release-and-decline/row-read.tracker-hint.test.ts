/** Tests of `row-read.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { PROJECT,refuseRead } from "../../../packaging/row-claim-reads/row-claim-tracker-hint.test.support.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { fetchLabels } from "../../../row-claim-program.ts";

afterEach(() => forgetActivation());

test("#1562 (4) a 404 on the row read says the number is not in THAT tracker and names the others, and keeps the cause on its first line", () => {
  refuseRead(Object.assign(new Error("Command failed: gh api repos/a11ign/a11ign/issues/1538\ngh: Not Found (HTTP 404)"), { status: 1, stderr: "gh: Not Found (HTTP 404)" }));
  assert.throws(() => fetchLabels(1538, { repo: "a11ign/a11ign", declaration: PROJECT }), (error: Error) => {
    const [first] = error.message.split("\n", 1);
    const hint = error.message.split("\n").find((line) => line.startsWith("#1538 "));
    assert.match(first, /^row-claim: could not read issue #1538 from a11ign\/a11ign -- refusing to guess whether it is claimed \(gh said: gh: Not Found \(HTTP 404\)\)\. Command failed: /, first);
    assert.match(hint ?? "", /^#1538 does not exist in a11ign\/a11ign, or this token cannot see it; the other declared trackers are `a11ign\/agent-org` \(`--tracker=agent-org`\)\./, error.message);
    return true;
  });
});

test("#1562 (4b) the 404 names no other tracker when none is declared besides this one", () => {
  refuseRead(Object.assign(new Error("Command failed: gh api\ngh: Not Found (HTTP 404)"), { status: 1, stderr: "gh: Not Found (HTTP 404)" }));
  assert.throws(() => fetchLabels(1538, { repo: "a11ign/a11ign", declaration: { tracker: [{ key: "", repo: "a11ign/a11ign" }] } }), /no other tracker is declared/);
});

test("#1562 (5) CONTROL: a rate-limited read is an outage, not a missing row, and is not hinted as one", () => {
  refuseRead(Object.assign(new Error("Command failed: gh api\ngh: API rate limit exceeded for user ID 328832207."), { status: 1, stderr: "gh: API rate limit exceeded for user ID 328832207." }));
  assert.throws(() => fetchLabels(1538, { repo: "a11ign/a11ign", declaration: PROJECT }), (error: Error) => {
    assert.match(error.message, /rate limit exceeded/);
    assert.doesNotMatch(error.message, /does not exist in|other declared trackers/, "a rate limit names no missing row");
    return true;
  });
});
