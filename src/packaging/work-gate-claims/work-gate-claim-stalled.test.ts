/**
 * Only the reading's own `nudgedAt > lastMoveAt` separates a release from a fresh nudge.
 * `backlog` goes with the `answer:` label, because `answer:` is not a state a row can stay in.
 * A branch already on origin keeps its tree when released, because the respawn's claim would refuse over that branch.
 * An action cause is re-offered no more than once per window.
 * The clean-tree check reads the branch's tip as well as HEAD: the fourth reading is the branch's, not HEAD's.
 * `adopt` is the only way into a tree another session stamped, and the ordinary claim refuses one.
 * A state directory that cannot be read is the "could not ask" case, where the older rules stay.
 * A VOIDED line takes back one delivery and only the one it names.
 */
import { afterEach, test } from "node:test";

import assert from "node:assert/strict";

import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";

import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";

import { profileFor } from "../../worker-profile.ts";

import { ledgerLine } from "../../wake/session-endings.ts";

import { claimRecordComment } from "../../row-claim-program.ts";

import { CLAIM_STALLED, commentMove } from "../../claim-stall/stall-causes-and-claim-readings.ts";

import { nudgeKey, nudgeDeliveredAt } from "../../claims/claim-stall.ts";

import { claimRecordOf } from "../../claims/claim-record.ts";

import { decidedBy } from "../../decisions/decided-by.ts";

import { forgetActivation } from "../../plugins/active.ts";

import { BRANCH, NOW, WORKTREE, ago, claim, iso, said } from "../../work-gate/claim-stalled/claim-stalled-fixture.ts";
import type { Comment } from "../../work-gate/claim-stalled/claim-stalled-fixture.types.ts";
import { CLAIM_RECORD_MARKER } from "../../claims/claim-labels.ts";

import { VOIDED } from "../../wake/seat-reset.ts";
import type { MarkedCommentOptions } from "./work-gate-claim-stalled.types.ts";

afterEach(() => forgetActivation());

test("#2470 the cause is in CAUSES, is FINISH (not START), is an ACTION cause (not JUDGMENT), and has a profile", () => {
  assert.ok(CAUSES.includes("claim-stalled"));
  assert.ok(!START_CAUSES.includes("claim-stalled"), "a stalled claim is work in flight: a drain must not withhold the nudge");
  assert.ok(!JUDGMENT_CAUSES.includes("claim-stalled"), "the answer is a nudge or a release, not a question -- so it is not on the judgment window");
  assert.equal("refusal" in profileFor("claim-stalled"), false);
  assert.equal(CLAIM_STALLED, "claim-stalled", "the orders spell it as a literal for worker-profile.test.ts's scan; this is the pin that the two agree");
});

test("#2470 the read the gate adds is counted in GH_READS, and it is conditional on a claimed row", () => {
  assert.match(GH_READS.conditionalOnClaimedBranches, /pr list --state merged/);
});

test("#2470 the nudge key has ONE spelling, and the ledger's delivery of it is read back through the REAL writer's format", () => {
  const key = nudgeKey("worker-7", 2407, 123);
  assert.equal(key, "worker-7/claim-stalled/row-2407/nudge-123");
  assert.equal(nudgeDeliveredAt(ledgerLine(456, key), key), 456, "wake's ledgerLine is what nudgeDeliveredAt reads: a change of format breaks THIS, not the release");
  assert.equal(nudgeDeliveredAt(ledgerLine(456, `${key}x`), key), null, "another key is not this one");
  assert.equal(nudgeDeliveredAt("", key), null);
  const voided = `${ledgerLine(456, key)}${NOW}\t${VOIDED}\t${key}\t456\n`;
  assert.equal(nudgeDeliveredAt(voided, key), null, "a delivery a restart killed was NOT delivered");
  assert.equal(nudgeDeliveredAt(`${ledgerLine(100, key)}${voided}`, key), 100, "and it takes back ONE delivery, the one it names");
  assert.equal(nudgeDeliveredAt(`${ledgerLine(456, key, { recipient: "worker-9" })}`, key), 456, "a recorded recipient does not hide the key");
});

test("#2470 the claim record round-trips through the REAL writer, and a RELEASE record is not a claim", () => {
  const record = claimRecordOf([said({ minutesAgo: 500 }), claim(300)]);
  assert.deepEqual([record?.branch, record?.worktree, record?.author], [BRANCH, WORKTREE, "a11ign-ai-workers"]);
  assert.equal(record?.at, ago(300));
  const released = { body: claimRecordComment({ session: "worker-7", released: true }), createdAt: iso(ago(10)), author: { login: "x" } };
  assert.equal(claimRecordOf([claim(300), released]), null, "the NEWEST record is a release, so nobody holds it -- the older claim must not be read");
  assert.equal(claimRecordOf([said({ minutesAgo: 5 })]), null, "no record at all (a dispatch, or a claim that named neither): cannot say when it was claimed");
});

test("#2470 a row comment counts only from the claim's OWN account and only after the claim; a claim record is not a comment", () => {
  const record = claimRecordOf([claim(300)])!;
  assert.equal(commentMove([claim(300), said({ minutesAgo: 200 })], record, "worker-7"), ago(200));
  assert.equal(commentMove([claim(300), said({ minutesAgo: 200, author: "a11ign-ai-leads" })], record, "worker-7"), null, "product-manager's audit is not the holder moving (#2416's '0h')");
  assert.equal(commentMove([said({ minutesAgo: 400 }), claim(300)], record, "worker-7"), null, "a comment BEFORE the claim is not a move on it");
  const second = { body: `${CLAIM_RECORD_MARKER}\n**Claim record** -- claimed by \`x\`.`, createdAt: iso(ago(100)), author: { login: "a11ign-ai-workers" } };
  assert.equal(commentMove([claim(300), second], record, "worker-7"), null);
});

const SCHEDULER = "a11ign-scheduler[bot]";
const WORKERS = "a11ign-workers[bot]";
/**
 * A comment as `plugins/github/wrapper/gh` posts it: the author's text, then the trailing `decided-by` line naming the seat and its run.
 * @param options the comment to write
 * @param options.minutesAgo how many minutes before NOW the comment was posted
 * @param options.role the seat that wrote it, named in the `decided-by` line
 * @param options.author the account that posted the comment
 */
const marked = ({ minutesAgo, role, author = WORKERS }: MarkedCommentOptions): Comment =>
  said({ minutesAgo, author, body: `the reading, as asked\n\n<!-- decided-by: ${role} run: 0b7a1c52-9d3e -->` });

test("#913 (1) a claim record by account A and a holder comment by account B marked with the holder's session IS a move, at the comment's own time", () => {
  const record = claimRecordOf([claim(300, { author: SCHEDULER })])!;
  assert.equal(record.author, SCHEDULER);
  assert.equal(commentMove([claim(300, { author: SCHEDULER }), marked({ minutesAgo: 200, role: "worker-7" })], record, "worker-7"), ago(200));
  assert.equal(commentMove([claim(300, { author: SCHEDULER }), said({ minutesAgo: 200, author: WORKERS })], record, "worker-7"), null,
    "the SAME comment with no marker is still not a move: the account differs and nothing says whose it is");
  assert.equal(commentMove([claim(300, { author: SCHEDULER }), marked({ minutesAgo: 200, role: "worker-7" }), marked({ minutesAgo: 90, role: "worker-7" })], record, "worker-7"), ago(90), "the newest one");
});

test("a decided-by marker names the session that wrote it, and a text without one names nobody", () => {
  assert.equal(decidedBy("no marker here"), null);
  assert.equal(decidedBy("x\n\n<!-- decided-by: worker-7 -->"), "worker-7", "the run-less spelling plugins/github/wrapper/gh writes when it has no run id");
});

test("#913 (2) a comment marked with ANOTHER session, one older than the claim record, and a record itself are not moves", () => {
  const record = claimRecordOf([claim(300, { author: SCHEDULER })])!;
  const base = claim(300, { author: SCHEDULER });
  assert.equal(commentMove([base, marked({ minutesAgo: 200, role: "product-manager", author: "a11ign-ai-leads" })], record, "worker-7"), null, "product-manager's audit is not the holder moving");
  assert.equal(commentMove([base, marked({ minutesAgo: 200, role: "worker-70" })], record, "worker-7"), null, "a role that merely STARTS with the session's name is not the session");
  assert.equal(commentMove([marked({ minutesAgo: 400, role: "worker-7" }), base], record, "worker-7"), null, "a comment BEFORE the claim record is not a move on it");
  const quoted = said({ minutesAgo: 200, author: WORKERS, body: "<!-- decided-by: worker-7 run: x -->\nquoting it\n\n<!-- decided-by: ceo run: y -->" });
  assert.equal(commentMove([base, quoted], record, "worker-7"), null, "the wrapper's own LAST line speaks for the comment, not a marker quoted above it");
  const second = { ...marked({ minutesAgo: 100, role: "worker-7" }), body: `${CLAIM_RECORD_MARKER}\n**Claim record** -- claimed by \`worker-7\`.\n\n<!-- decided-by: worker-7 -->` };
  assert.equal(commentMove([base, second], record, "worker-7"), null, "a claim record carrying the marker is still a record");
  assert.equal(decidedBy("no marker here"), null);
  assert.equal(decidedBy("x\n\n<!-- decided-by: worker-7 -->"), "worker-7", "the run-less spelling plugins/github/wrapper/gh writes when it has no run id");
});
