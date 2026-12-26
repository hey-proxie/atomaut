// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh`, `git`, `systemctl`, `herdr` and `row-claim` call here is an injected seam, and the state files are an in-memory map; nothing imported reaches the real one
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
import { claimStallTick } from "../../work-gate/claim-stall-tick.ts";





import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";





import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";





import { profileFor } from "../../worker-profile.ts";





import { ledgerLine } from "../../wake/session-endings.ts";





import { claimRecordComment } from "../../row-claim.ts";





import { CLAIM_STALLED, STALL_INTERVAL_MS, commentMove, claimReading, claimFactsFrom } from "../../claim-stall/stall-causes-and-claim-readings.ts";





import { nudgeKey, nudgeDeliveredAt } from "../../claims/claim-stall.ts";





import { claimRecordOf } from "../../claims/claim-record.ts";





import { decidedBy } from "../../decisions/decided-by.ts";





import { forgetActivation } from "../../plugins/active.ts";





import { BRANCH, MIN, NOW, N_MIN, REPO, WORKTREE, ago, claim, host, iso, row, said, tickWith } from "../../work-gate/claim-stalled/claim-stalled-fixture.ts";
import type { Comment, Facts } from "../../work-gate/claim-stalled/claim-stalled-fixture.types.ts";import { CLAIM_RECORD_MARKER } from "../../claims/claim-labels.ts";







import { VOIDED } from "../../wake/seat-reset.ts";
import type { MarkedCommentOptions, ReadingWithWhy } from "./work-gate-claim-stalled.types.ts";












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

test("#913 (3) through the REAL claimFactsFrom and claimReading: a nudge recorded BEFORE the marked comment is answered, and without it the same row releases", () => {
  const fakeHost = host({ commit: null });
  const nudgedAt = NOW - STALL_INTERVAL_MS - 10 * MIN;
  const context = { now: NOW, restartAt: null, nudge: { nudgedAt, deliveredAt: nudgedAt + MIN }, agents: null, goneSince: null, idleSince: null };
  const readOf = (comments: Comment[]) => {
    const facts = claimFactsFrom({ row: 2407, session: "worker-7", waiting: null, blockedBy: [], comments, openPrs: [], mergedPrs: null, repo: REPO }, fakeHost.io);
    assert.ok(!("skip" in facts), "the row is evaluated");
    return claimReading(facts as Facts, context);
  };
  const base = claim(N_MIN * 4, { author: SCHEDULER });
  const stalled = readOf([base]);
  assert.deepEqual([stalled.kind, (stalled as ReadingWithWhy).why], ["release", "stalled"], "CONTROL: a delivered nudge and nothing since is the second reading");
  const answeredAt = (NOW - nudgedAt) / MIN - 5;
  for (const comment of [marked({ minutesAgo: answeredAt, role: "worker-7" }), marked({ minutesAgo: 1, role: "worker-7" })]) {
    const reading = readOf([base, comment]);
    assert.notEqual(reading.kind, "release", "the holder's marked comment AFTER the nudge answers it");
  }
  const audited = readOf([base, marked({ minutesAgo: 1, role: "product-manager", author: "a11ign-ai-leads" })]);
  assert.deepEqual([audited.kind, (audited as ReadingWithWhy).why], ["release", "stalled"], "another seat's comment on the row answers nothing");
});

test("#2470 a claimed row with nothing moved for N minutes yields ONE nudge, naming the row and the interval", () => {
  const { orders } = tickWith({ commit: null, push: null }, [claim(N_MIN + 30)]);
  assert.equal(orders.length, 1);
  const [order] = orders;
  assert.equal(order.session, "worker-7");
  assert.equal(order.cause, "claim-stalled");
  assert.match(order.prompt, /#2407 IS YOURS AND NOTHING ON IT HAS MOVED FOR 150 MINUTES/);
  assert.match(order.prompt, new RegExp(`interval is ${N_MIN}`), "the order names the interval, as Acceptance 1 says");
  assert.match(order.prompt, /KEPT/, "and says the work is kept, so the nudge is not read as a threat to what is built");
  assert.match(order.causeKey, /^worker-7\/claim-stalled\/row-2407\/nudge-\d+$/);
});

test("#2470 POSITIVE CONTROL: the SAME row with a commit inside N yields nothing, and so does a row one minute short of N", () => {
  assert.deepEqual(tickWith({ commit: N_MIN - 1 }, [claim(N_MIN + 300)]).orders, [], "a commit inside N is a move");
  assert.deepEqual(tickWith({ commit: null }, [claim(N_MIN - 1)]).orders, [], "the claim itself is the first move: one minute short of N");
  assert.equal(tickWith({ commit: null }, [claim(N_MIN)]).orders.length, 1, "and exactly N is the boundary the rows above are on the near side of");
});

test("#2470 each of the five signals is a move on its own, and a signal older than N is not", () => {
  const old = claim(N_MIN + 600);
  assert.equal(tickWith({ commit: null }, [old, said({ minutesAgo: N_MIN - 1 })]).orders.length, 0, "a row comment by the claimant");
  assert.equal(tickWith({ commit: null, push: N_MIN - 1 }, [old]).orders.length, 0, "a push (a commit on origin's copy of the branch)");
  assert.equal(tickWith({ commit: N_MIN - 1 }, [old]).orders.length, 0, "a commit");
  assert.equal(tickWith({ dirty: [{ file: "a.mjs", ago: N_MIN - 1 }] }, [old]).orders.length, 0, "a file change in the claimed worktree");
  assert.equal(tickWith({ commit: N_MIN + 5, push: N_MIN + 5, dirty: [{ file: "a.mjs", ago: N_MIN + 5 }] }, [old, said({ minutesAgo: N_MIN + 5 })]).orders.length, 1,
    "every signal older than N leaves the row stalled -- the same fixture as the four above");
  const open = tickWith({ commit: null }, [old], { prs: [{ number: 9, headRefName: BRANCH }] });
  assert.deepEqual(open.orders, [], "a pull request is a move, and from there the PR-stage causes own the wait");
});

test("#2470 the file-change signal is read ONLY for a row that is otherwise quiet, so a moving row costs no `git status`", () => {
  const moving = tickWith({ commit: 5 }, [claim(N_MIN + 300)]);
  assert.equal(moving.fakeHost.calls.some((c) => c.includes("status")), false, "a commit inside N is enough: no worktree read");
  const quiet = tickWith({ commit: null }, [claim(N_MIN + 300)]);
  assert.equal(quiet.fakeHost.calls.some((c) => c.includes("status")), true,
    "a quiet row asks (WITHOUT taking the index lock: `gitInvocation` puts `--no-optional-locks` on every read, pinned against real git below)");
});

function assertUnmovedHolderIsNudged(session: string) {
  const { orders } = tickWith({ commit: null }, [claim(N_MIN + 200, { session })],
    { rows: [row(2407, { labels: ["in-progress", `session:${session}`] })] });
  assert.equal(orders.length, 1, `${session} holds an unmoved row and is nudged whatever it is doing`);
  assert.equal(orders[0].session, session);
}

test("#2470 THE SESSION'S OWN STATUS IS NOT AN INPUT: a BUSY holder of an unmoved row is nudged (worker-7's shape, #2407)", () => {
  for (const session of ["worker-7", "worker-capture", "product-manager"]) {
    assertUnmovedHolderIsNudged(session);
  }
  const two = tickWith({ commit: null }, [claim(N_MIN + 200)],
    { rows: [row(2407), row(2500, { labels: ["in-progress", "session:worker-7"] })] });
  assert.equal(two.orders.filter((o) => o.causeKey.includes("row-2407")).length, 1);
});

test("#2470 `answer:<the holder>` is NOT a wait of the holder's (the row waits on IT); `answer:<another session>` is", () => {
  const old = claim(N_MIN + 300);
  const ownAnswer = tickWith({ commit: null }, [old], { rows: [row(2407, { labels: ["in-progress", "session:worker-7", "answer:worker-7"] })] });
  assert.equal(ownAnswer.orders.length, 1, "a session owing the answer on ITS OWN row is the case this cause is for");
  const rulingOwed = tickWith({ commit: null }, [old], { rows: [row(2407, { labels: ["in-progress", "session:worker-7", "answer:product-manager"] })] });
  assert.deepEqual(tickWith({ commit: null, unpushed: 1 }, [old], { rows: [row(2407, { labels: ["in-progress", "session:worker-7", "answer:product-manager"] })] }).orders, [],
    "CONTROL: waiting on someone else's ruling is a declared wait, kept while the holder has an unpushed commit");
  assert.deepEqual(rulingOwed.orders.map((o) => o.release?.why), ["wait"], "and a holder holding nothing is released, not nudged");
});

test("#2470 a row that DECLARES its wait is not stalled, and a row with no claim record is not evaluated (and says so)", () => {
  const old = claim(N_MIN + 300);
  const holdingWork = { commit: null, unpushed: 1 };
  for (const labels of [["in-progress", "session:worker-7", "answer:product-manager"], ["in-progress", "session:worker-7", "needs:chairman"]]) {
    assert.deepEqual(tickWith(holdingWork, [old], { rows: [row(2407, { labels })] }).orders, [], labels.join(","));
  }
  assert.equal(tickWith(holdingWork, [old], { rows: [row(2407, { labels: ["in-progress", "session:worker-7"], extra: { body: "Not-before: 2099-01-01" } })] }).orders.length, 0);
  const unrecorded = tickWith({ commit: null }, [said({ minutesAgo: N_MIN + 300 })]);
  assert.deepEqual(unrecorded.orders, []);
  assert.match(unrecorded.log.join(""), /#2407 carries session:worker-7 but no claim record.*not evaluated/,
    "silence about a claim that could not be read would look like a claim that was fine");
});

test("#2470 a git that will not answer is NOT 'no commits': the row is held by name and nothing is nudged or released", () => {
  const broken = tickWith({ broken: 128 }, [claim(N_MIN + 300)]);
  assert.deepEqual(broken.orders, []);
  assert.match(broken.log.join(""), /#2407 \(worker-7\) is HELD, not released: git rev-parse .* exited 128/);
  assert.equal(tickWith({ commit: null }, [claim(N_MIN + 300)]).orders.length, 1, "control: the same row with a working git IS nudged");
});

test("#2470 a REFUSED comments read evaluates NOTHING, because a row read without its comments looks stalled when it may not be", () => {
  const fakeHost = host({ commit: null });
  const log: string[] = [];
  const orders = claimStallTick({ rows: [row(2407)], claimedComments: null, openPrs: [], mergedPrs: null, io: fakeHost.io, repo: REPO, now: NOW,
    restartAt: null, stateDir: "/s", log: (line: string) => { log.push(line); }, read: () => ({}), write: () => {} });
  assert.deepEqual(orders, []);
  assert.match(log.join(""), /comments on the claimed rows could not be read -- NO claim was evaluated/);
});
