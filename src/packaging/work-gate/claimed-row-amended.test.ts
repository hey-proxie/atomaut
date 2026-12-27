/** Constraints added to a claimed row after the claim: the order that wakes its holder, and which comments and body markers count. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { readClaimedRowComments } from "../../work-gate/reads.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { connectionOf, readsRowsByLabel } from "../row-state/rows-by-label-fixtures.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

const CLAIM_RECORD = { id: "IC_claim", body: "<!-- row-claim: claim record -->\n**Claim record** -- claimed by `worker-capture`." };

test("#2182: it is a JUDGMENT cause -- its answer is durable, so an unchanged row is not re-asked", () => {
  assert.ok(CAUSES.includes("claimed-row-amended"),
    "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(JUDGMENT_CAUSES.includes("claimed-row-amended"),
    "a holder who has decided to wait reaches the same answer on every re-ask");
  assert.ok(!START_CAUSES.includes("claimed-row-amended"),
    "FINISH: its subject is a row the session already holds");
});

test("#2110: claimed-row-amended is a FINISH cause, and a drain is where withholding it costs most", () => {
  assert.ok(CAUSES.includes("claimed-row-amended"),
    "it must be in CAUSES or worker-profile refuses it at run time");
  assert.ok(!START_CAUSES.includes("claimed-row-amended"),
    "its subject is a row the session ALREADY HOLDS -- and a window exists to LAND work in flight, which "
    + "is exactly when a build finished against an unread rule is least affordable");
});

test("#2110: the claimed-row read is ONE call, filtered server-side, and refuses to `null`", () => {
  const calls: string[][] = [];
  const rows = readClaimedRowComments((commandArguments: string[]) => {
    calls.push(commandArguments);
    return connectionOf([{ number: 2099, comments: [CLAIM_RECORD] }]);
  });
  assert.equal(calls.length, 1, "one call for the whole claimed population -- never one per row");
  assert.deepEqual(readsRowsByLabel(calls[0]), { label: "in-progress", state: "OPEN" });
  assert.match(calls[0].join(" "), /comments\(first:\d+\)\{nodes\{id body createdAt author\{login\}\}\}/, "and it asks for the comments, which is the whole point of the read");
  assert.equal(rows?.length, 1);
  assert.deepEqual(rows?.[0].comments, [CLAIM_RECORD], "the comments come back as the array the comparisons read, not as a `{ nodes }` connection");
  assert.equal(readClaimedRowComments(() => { throw new Error("HTTP 403"); }), null,
    "#1286's rule: a refused read is `null` and never `[]` -- a refusal that reads as an empty page "
    + "reports every claimed row as unamended");
});
