// no-token: gh -- every `gh`, `git`, `systemctl`, `herdr` and `row-claim` call here is an injected seam, and the state files are an in-memory map; nothing imported reaches the real one
/**
 * #2470: A CLAIM THAT DOES NOT MOVE, AND NOTHING THAT SAID SO.
 *
 * `worker-7` held three rows and worked another while `../wt-2407` held 215 lines uncommitted, unpushed, no PR, last file change seven
 * hours before. The gate had no cause for a claim going unmoved, and the one nudge that worked was a `ceo` turn spent reading a pane.
 *
 * THE POSITIVE CONTROL FOR EVERY "NOTHING FIRES" ASSERTION IS THE SAME FIXTURE WITH ONE THING CHANGED. A row with a commit inside N
 * yields no order only because the row with the SAME clock and NO commit yields one; and a second reading with a move after the nudge
 * releases nothing only because the same second reading with none releases. Nothing here is asserted against an empty population.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { claimStallTick } from "./work-gate/claim-stall-tick.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "./cause-declaration.ts";
import { GH_READS } from "./work-gate/reads/read-memo-and-exit.ts";
import { profileFor } from "./worker-profile.ts";
import { ledgerLine } from "./wake/session-endings.ts";
import { VOIDED } from "./wake/seat-reset.ts";
import { claimRecordComment, claimRow } from "./row-claim.ts";
import { CLAIM_RECORD_MARKER } from "./claim-labels.ts";
import {
  CLAIM_STALLED, STALL_INTERVAL_MS, STALL_UNTOLD_RELEASE_MS, GONE_CONFIRM_MS, commentMove,
  claimReading, claimFactsFrom,
} from "./claim-stall/stall-causes-and-claim-readings.ts";
import { nudgeKey, nudgeDeliveredAt, nextStallState } from "./claim-stall.ts";
import { StallMemory } from "./claim-stall/stall-memory.test.support.ts";
import { claimRecordOf } from "./claim-record.ts";
import { decidedBy } from "./decided-by.ts";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import { fakeRow } from "./plugins/fakes/code-host-rows.ts";
import { REPO as TRACKER_REPO } from "./project-identity.ts";
import {
  BRANCH, GONE_LISTING, MIN, NOW, N_MIN, REPO, SCHEDULER, WORKERS, WORKTREE, ago, claim,
  claimNothing, firstTickOf, host, iso, marked, nudgeDelivered, released, row, said, tickWith,
} from "./work-gate-claim-stalled.test.support.ts";
import type { Comment, Facts } from "./work-gate-claim-stalled.test.support.ts";

afterEach(() => forgetActivation());

// --- Done-when 1 & Acceptance 3: the cause exists, is classified, and has a profile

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
  assert.equal(nudgeDeliveredAt(`${ledgerLine(456, key, "worker-9")}`, key), 456, "a recorded recipient does not hide the key");
});

// --- the claim record, read

test("#2470 the claim record round-trips through the REAL writer, and a RELEASE record is not a claim", () => {
  const record = claimRecordOf([said(500), claim(300)]);
  assert.deepEqual([record?.branch, record?.worktree, record?.author], [BRANCH, WORKTREE, "a11ign-ai-workers"]);
  assert.equal(record?.at, ago(300));
  const released = { body: claimRecordComment({ session: "worker-7", released: true }), createdAt: iso(ago(10)), author: { login: "x" } };
  assert.equal(claimRecordOf([claim(300), released]), null, "the NEWEST record is a release, so nobody holds it -- the older claim must not be read");
  assert.equal(claimRecordOf([said(5)]), null, "no record at all (a dispatch, or a claim that named neither): cannot say when it was claimed");
});

test("#2470 a row comment counts only from the claim's OWN account and only after the claim; a claim record is not a comment", () => {
  const record = claimRecordOf([claim(300)])!;
  assert.equal(commentMove([claim(300), said(200)], record, "worker-7"), ago(200));
  assert.equal(commentMove([claim(300), said(200, "a11ign-ai-leads")], record, "worker-7"), null, "product-manager's audit is not the holder moving (#2416's '0h')");
  assert.equal(commentMove([said(400), claim(300)], record, "worker-7"), null, "a comment BEFORE the claim is not a move on it");
  const second = { body: `${CLAIM_RECORD_MARKER}\n**Claim record** -- claimed by \`x\`.`, createdAt: iso(ago(100)), author: { login: "a11ign-ai-workers" } };
  assert.equal(commentMove([claim(300), second], record, "worker-7"), null);
});

// --- agent-org#913: the holder's comment is a move whatever account the claim record was written under

test("#913 (1) a claim record by account A and a holder comment by account B marked with the holder's session IS a move, at the comment's own time", () => {
  const record = claimRecordOf([claim(300, { author: SCHEDULER })])!;
  assert.equal(record.author, SCHEDULER);
  assert.equal(commentMove([claim(300, { author: SCHEDULER }), marked(200, "worker-7")], record, "worker-7"), ago(200));
  assert.equal(commentMove([claim(300, { author: SCHEDULER }), said(200, WORKERS)], record, "worker-7"), null,
    "the SAME comment with no marker is still not a move: the account differs and nothing says whose it is");
  assert.equal(commentMove([claim(300, { author: SCHEDULER }), marked(200, "worker-7"), marked(90, "worker-7")], record, "worker-7"), ago(90), "the newest one");
});

test("#913 (2) a comment marked with ANOTHER session, one older than the claim record, and a record itself are not moves", () => {
  const record = claimRecordOf([claim(300, { author: SCHEDULER })])!;
  const base = claim(300, { author: SCHEDULER });
  assert.equal(commentMove([base, marked(200, "product-manager", "a11ign-ai-leads")], record, "worker-7"), null, "product-manager's audit is not the holder moving");
  assert.equal(commentMove([base, marked(200, "worker-70")], record, "worker-7"), null, "a role that merely STARTS with the session's name is not the session");
  assert.equal(commentMove([marked(400, "worker-7"), base], record, "worker-7"), null, "a comment BEFORE the claim record is not a move on it");
  const quoted = said(200, WORKERS, "<!-- decided-by: worker-7 run: x -->\nquoting it\n\n<!-- decided-by: ceo run: y -->");
  assert.equal(commentMove([base, quoted], record, "worker-7"), null, "the wrapper's own LAST line speaks for the comment, not a marker quoted above it");
  const second = { ...marked(100, "worker-7"), body: `${CLAIM_RECORD_MARKER}\n**Claim record** -- claimed by \`worker-7\`.\n\n<!-- decided-by: worker-7 -->` };
  assert.equal(commentMove([base, second], record, "worker-7"), null, "a claim record carrying the marker is still a record");
  assert.equal(decidedBy("no marker here"), null);
  assert.equal(decidedBy("x\n\n<!-- decided-by: worker-7 -->"), "worker-7", "the run-less spelling plugins/github/wrapper/gh writes when it has no run id");
});

test("#913 (3) through the REAL claimFactsFrom and claimReading: a nudge recorded BEFORE the marked comment is answered, and without it the same row releases", () => {
  const fakeHost = host({ commit: null });
  const nudgedAt = NOW - STALL_INTERVAL_MS - 10 * MIN;
  const ctx = { now: NOW, restartAt: null, nudge: { nudgedAt, deliveredAt: nudgedAt + MIN } };
  const readOf = (comments: Comment[]) => {
    const facts = claimFactsFrom({ row: 2407, session: "worker-7", waiting: null, blockedBy: [], comments, openPrs: [], mergedPrs: null, repo: REPO }, fakeHost.io);
    assert.ok(!("skip" in facts), "the row is evaluated");
    return claimReading(facts as Facts, ctx);
  };
  const base = claim(N_MIN * 4, { author: SCHEDULER });
  const stalled = readOf([base]);
  assert.deepEqual([stalled.kind, (stalled as { why?: string }).why], ["release", "stalled"], "CONTROL: a delivered nudge and nothing since is the second reading");
  const answeredAt = (NOW - nudgedAt) / MIN - 5; // five minutes after the nudge
  for (const comment of [marked(answeredAt, "worker-7"), marked(1, "worker-7")]) {
    const reading = readOf([base, comment]);
    assert.notEqual(reading.kind, "release", "the holder's marked comment AFTER the nudge answers it");
  }
  const audited = readOf([base, marked(1, "product-manager", "a11ign-ai-leads")]);
  assert.deepEqual([audited.kind, (audited as { why?: string }).why], ["release", "stalled"], "another seat's comment on the row answers nothing");
});

// --- Done-when 3 & Acceptance 1: the nudge fires on a claimed, unmoved row and NOT on one with a commit inside N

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
  assert.equal(tickWith({ commit: null }, [old, said(N_MIN - 1)]).orders.length, 0, "a row comment by the claimant");
  assert.equal(tickWith({ commit: null, push: N_MIN - 1 }, [old]).orders.length, 0, "a push (a commit on origin's copy of the branch)");
  assert.equal(tickWith({ commit: N_MIN - 1 }, [old]).orders.length, 0, "a commit");
  assert.equal(tickWith({ dirty: [{ file: "a.mjs", ago: N_MIN - 1 }] }, [old]).orders.length, 0, "a file change in the claimed worktree");
  assert.equal(tickWith({ commit: N_MIN + 5, push: N_MIN + 5, dirty: [{ file: "a.mjs", ago: N_MIN + 5 }] }, [old, said(N_MIN + 5)]).orders.length, 1,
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

test("#2470 THE SESSION'S OWN STATUS IS NOT AN INPUT: a BUSY holder of an unmoved row is nudged (worker-7's shape, #2407)", () => {
  // The reading has no status parameter at all, so this is pinned structurally: the facts and the context that `claimReading` is given
  // carry nothing about the session but its name, and the same fixture yields the nudge for any session.
  for (const session of ["worker-7", "worker-capture", "product-manager"]) {
    const { orders } = tickWith({ commit: null }, [claim(N_MIN + 200, { session })],
      { rows: [row(2407, ["in-progress", `session:${session}`])] });
    assert.equal(orders.length, 1, `${session} holds an unmoved row and is nudged whatever it is doing`);
    assert.equal(orders[0].session, session);
  }
  // ...and holding ANOTHER row, in motion, does not shield this one: the signal is per ROW.
  const two = tickWith({ commit: null }, [claim(N_MIN + 200)],
    { rows: [row(2407), row(2500, ["in-progress", "session:worker-7"])] });
  assert.equal(two.orders.filter((o) => o.causeKey.includes("row-2407")).length, 1);
});

test("#2470 `answer:<the holder>` is NOT a wait of the holder's (the row waits on IT); `answer:<another session>` is", () => {
  const old = claim(N_MIN + 300);
  const ownAnswer = tickWith({ commit: null }, [old], { rows: [row(2407, ["in-progress", "session:worker-7", "answer:worker-7"])] });
  assert.equal(ownAnswer.orders.length, 1, "a session owing the answer on ITS OWN row is the case this cause is for");
  const rulingOwed = tickWith({ commit: null }, [old], { rows: [row(2407, ["in-progress", "session:worker-7", "answer:product-manager"])] });
  // #4637: a declared wait is respected for a holder with work to protect, and RELEASES one that holds nothing
  assert.deepEqual(tickWith({ commit: null, unpushed: 1 }, [old], { rows: [row(2407, ["in-progress", "session:worker-7", "answer:product-manager"])] }).orders, [],
    "CONTROL: waiting on someone else's ruling is a declared wait, kept while the holder has an unpushed commit");
  assert.deepEqual(rulingOwed.orders.map((o) => o.release?.why), ["wait"], "and a holder holding nothing is released, not nudged");
});

test("#2470 a row that DECLARES its wait is not stalled, and a row with no claim record is not evaluated (and says so)", () => {
  const old = claim(N_MIN + 300);
  // a holder holding work keeps its declared wait (#4637 releases only a holder holding nothing, pinned in `claim-wait-release.test.ts`)
  const holdingWork = { commit: null, unpushed: 1 };
  for (const labels of [["in-progress", "session:worker-7", "answer:product-manager"], ["in-progress", "session:worker-7", "needs:chairman"]]) {
    assert.deepEqual(tickWith(holdingWork, [old], { rows: [row(2407, labels)] }).orders, [], labels.join(","));
  }
  assert.equal(tickWith(holdingWork, [old], { rows: [row(2407, ["in-progress", "session:worker-7"], { body: "Not-before: 2099-01-01" })] }).orders.length, 0);
  const unrecorded = tickWith({ commit: null }, [said(N_MIN + 300)]);
  assert.deepEqual(unrecorded.orders, []);
  assert.match(unrecorded.log.join(""), /#2407 carries session:worker-7 but no claim record.*not evaluated/,
    "silence about a claim that could not be read would look like a claim that was fine");
});

test("#2470 a git that will not answer is NOT 'no commits': the row is held by name and nothing is nudged or released", () => {
  const broken = tickWith({ broken: 128 }, [claim(N_MIN + 300)]);
  assert.deepEqual(broken.orders, []);
  // agent-org#1083: the commit is read when the reading asks for it, so the refusal is a `holding` reading rather than a build-time skip
  assert.match(broken.log.join(""), /#2407 \(worker-7\) is HELD, not released: git rev-parse .* exited 128/);
  assert.equal(tickWith({ commit: null }, [claim(N_MIN + 300)]).orders.length, 1, "control: the same row with a working git IS nudged");
});

test("#2470 a REFUSED comments read evaluates NOTHING, because a row read without its comments looks stalled when it may not be", () => {
  const fakeHost = host({ commit: null });
  const log: string[] = [];
  const orders = claimStallTick({ rows: [row(2407)], claimedComments: null, openPrs: [], mergedPrs: null, io: fakeHost.io, repo: REPO, now: NOW,
    restartAt: null, stateDir: "/s", log: (line: string) => log.push(line), read: () => ({}), write: () => {} });
  assert.deepEqual(orders, []);
  assert.match(log.join(""), /comments on the claimed rows could not be read -- NO claim was evaluated/);
});

// --- Done-when 4 & Acceptance 2: the second reading

// --- #3407: a claim that names no branch or worktree has its OWN record, so the stall check can read it

test("#3407 (1) a nothing-claim round-trips through the REAL writer as a CLAIM with a null branch and worktree; a release is still `null`", () => {
  const record = claimRecordOf([claimNothing(300)]);
  assert.notEqual(record, null);
  assert.deepEqual([record?.branch, record?.worktree, record?.nothing, record?.at, record?.author], [null, null, true, ago(300), "a11ign-ai-workers"]);
  assert.equal(claimRecordOf([claimNothing(300), released(10)]), null, "CONTROL: the release spelling is not a claim, so the two spellings stay distinct");
  assert.equal(claimRecordOf([claim(300)])?.nothing, false, "CONTROL: a claim that names a branch is not a nothing-claim");
});

test("#3407 (1) `claimRow` with no branch and no worktree POSTS the nothing-claim, and a claim naming a branch posts the one it always did", () => {
  const post = (opts: { branch?: string; worktree?: string }) => {
    const host = createFakeCodeHost();
    host.rowsWorld.repo = TRACKER_REPO;
    const row = fakeRow(host.rowsWorld, 3407, { title: "A row", labels: ["ready"], onBoard: true,
      body: "## Region\n\nNo file declared here.\n\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n" });
    host.rowsWorld.rows.set(3407, row);
    substituteCodeHost(host);
    const noGh = (cmd: string): string => { throw new Error(`a claim reached \`${cmd}\` through its run: GitHub is the code host's`); };
    const got = claimRow(3407, "worker-3407", { run: noGh as never, moveStatus: () => ({ moved: true }), instance: { spare: false, rows: [] }, ...opts });
    assert.equal(got.claimed, true);
    return row.comments.map((comment) => comment.body).filter((body) => body.includes(CLAIM_RECORD_MARKER));
  };
  const [none] = post({});
  assert.match(none, /claimed by `worker-3407`/);
  assert.match(none, /^Claimed-nothing: .+$/m);
  assert.equal(claimRecordOf([{ body: none, createdAt: iso(ago(5)) }])?.nothing, true, "what the writer posts, the reader reads as a nothing-claim");
  const [named] = post({ branch: BRANCH, worktree: WORKTREE });
  assert.doesNotMatch(named, /Claimed-nothing/);
  assert.match(named, new RegExp(`^Claimed-branch: ${BRANCH}$`, "m"));
});

test("#3407 (2) a row whose only record is a RELEASE followed by a nothing-claim is EVALUATED, not skipped -- and the release alone still is", () => {
  const evaluated = tickWith({ commit: null }, [claim(N_MIN * 5), released(N_MIN * 4), claimNothing(N_MIN + 30)]);
  assert.equal(evaluated.log.join("").includes("not evaluated"), false, "nothing is skipped: the nothing-claim is the newest record and is a claim");
  assert.equal(evaluated.orders.length, 1, "and the clock reads it: past the interval, with no move, it is nudged");
  const skipped = tickWith({ commit: null }, [claim(N_MIN * 5), released(N_MIN * 4)]);
  assert.match(skipped.log.join(""), /no claim record names when or where.*not evaluated/, "CONTROL: the release alone is the skip it was");
  assert.deepEqual(tickWith({ commit: null }, [claimNothing(N_MIN - 1)]).orders, [], "CONTROL: inside the interval the same claim is moving, and nothing is sent");
  assert.deepEqual(tickWith({ commit: null }, [claimNothing(N_MIN + 30), said(N_MIN - 1)]).orders, [], "CONTROL: a comment by the claimant is a move for it too");
});

test("#3407 (3) an evaluated nothing-claim past the interval gets the NUDGE and is NEVER released, however long it stays quiet", () => {
  const { memory, comments, first } = firstTickOf(claimNothing);
  assert.equal(first.orders.length, 1);
  assert.equal(first.orders[0].cause, "claim-stalled");
  assert.equal(first.orders[0].release, undefined, "the first reading is the nudge");
  const nudgedAt = (memory["2407"] as { nudgedAt: number }).nudgedAt;
  const delivered = nudgeDelivered(nudgedAt, NOW + 5 * MIN);
  // The very shapes that RELEASE a branch claim: N after the nudge was delivered, and 2N after one that never was.
  for (const [minutes, ledger] of [[5 + N_MIN, delivered], [N_MIN * 10, delivered], [N_MIN * 10, ""]] as [number, string][]) {
    const later = tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + minutes * MIN, ledger });
    assert.deepEqual(later.orders.filter((o) => o.release), [], `no release at +${minutes} minutes (ledger ${ledger === "" ? "empty" : "delivered"})`);
    assert.deepEqual(Object.keys(later.memory), ["2407"], "and the nudge stays remembered, so it is not sent a second time as a fresh first reading");
  }
  // POSITIVE CONTROL: the SAME fixture claiming a branch is released at the first of those times.
  const branchMemory = tickWith({ commit: null }, [claim(N_MIN * 3)]).memory;
  const branchNudgedAt = (branchMemory["2407"] as { nudgedAt: number }).nudgedAt;
  const branchRelease = tickWith({ commit: null }, [claim(N_MIN * 3)], { memory: { ...branchMemory }, now: NOW + (5 + N_MIN) * MIN,
    ledger: nudgeDelivered(branchNudgedAt, NOW + 5 * MIN) });
  assert.equal(branchRelease.orders[0]?.release?.why, "stalled", "CONTROL: a claim naming a branch releases on exactly this clock");
});

test("#3407 (3) the OTHER releases do not reach a nothing-claim either: a blockedBy edge, and a holder gone from herdr's listing", () => {
  const blocked = tickWith({ commit: null }, [claimNothing(10)], { blockedBy: [99] });
  assert.deepEqual(blocked.orders, [], "(8) holds nothing built is NOT said of a claim whose work is not a commit");
  assert.equal(tickWith({ commit: null }, [claim(10)], { blockedBy: [99] }).orders[0]?.release?.why, "blocked", "CONTROL: a branch claim is released on the same edge");
  const memory: Record<string, unknown> = { "2407": { session: "worker-7", goneSince: NOW - GONE_CONFIRM_MS - MIN } };
  const gone = tickWith({ commit: null }, [claimNothing(10)], { memory: { ...memory }, agents: GONE_LISTING });
  assert.deepEqual(gone.orders.filter((o) => o.release), [], "a gone holder's nothing-claim is not released by the gone clock");
  assert.equal(tickWith({ commit: null }, [claim(10)], { memory: { ...memory }, agents: GONE_LISTING }).orders[0]?.release?.why, "gone",
    "CONTROL: the same listing releases a branch claim");
});

test("#2470 a second reading with nothing moved RELEASES -- N after the nudge was DELIVERED; with something moved it does NOT", () => {
  const comments = [claim(N_MIN * 3)];
  const first = tickWith({ commit: null }, comments);
  const { memory } = first;
  assert.equal(first.orders.length, 1, "first reading: the nudge");
  assert.deepEqual(Object.keys(memory), ["2407"], "and it is WRITTEN DOWN, or a released row would carry no memory of it");
  const nudgedAt = (memory["2407"] as { nudgedAt: number }).nudgedAt;

  // UNDELIVERED (a holder that is `working`): the SAME nudge is offered on every tick, however long -- and nothing is released.
  for (const minutes of [5, 30, 90]) {
    const offered = tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + minutes * MIN });
    assert.deepEqual(offered.orders.map((o) => o.causeKey), [first.orders[0].causeKey], `still offered ${minutes} minutes on, byte-identical so it is one delivery`);
  }

  // DELIVERED at +5 minutes: never offered again (the ledger holds a delivered key for one window only, so a longer offer would send it twice)...
  const delivered = nudgeDelivered(nudgedAt, NOW + 5 * MIN);
  assert.deepEqual(tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + 6 * MIN, ledger: delivered }).orders, [], "delivered: silence");
  // ...and the grace runs from the DELIVERY: one minute short of N after it there is no release, and N after it there is.
  const justShort = tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + 5 * MIN + STALL_INTERVAL_MS - MIN, ledger: delivered });
  assert.deepEqual(justShort.orders, [], "N after the NUDGE is not N after it was TOLD");
  const later = NOW + 5 * MIN + STALL_INTERVAL_MS;
  const second = tickWith({ commit: null }, comments, { memory: { ...memory }, now: later, ledger: delivered });
  assert.equal(second.orders.length, 1);
  assert.equal(second.orders[0].release!.why, "stalled");
  assert.equal(second.orders[0].release!.row, 2407);
  assert.equal(second.orders[0].release!.session, "worker-7");

  // THE CONTROL, one thing changed: a commit AFTER the nudge and the same second reading releases nothing.
  const moved = tickWith({ commit: 60 }, comments, { memory: { ...memory }, now: later, ledger: delivered });
  assert.deepEqual(moved.orders.filter((o) => o.release), [], "a move after the nudge is not 'nothing moved'");
  assert.deepEqual(Object.keys(moved.memory), [], "and the row's nudge is FORGOTTEN, so a second stall is a first reading and not last week's release");
});

test("#2470 a nudge that NEVER reached its holder (busy, out of allowance, gone) releases at 2N from the nudge, and never at N", () => {
  const memory = { "2407": { session: "worker-7", nudgedAt: NOW } };
  const comments = [claim(N_MIN * 5)];
  const atN = tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + STALL_INTERVAL_MS + MIN });
  assert.equal(atN.orders.filter((o) => o.release).length, 0, "N after an UNDELIVERED nudge: the holder has not been told, so it is not released");
  assert.equal(atN.orders.length, 1, "and the nudge is still being offered");
  const atTwoN = tickWith({ commit: null }, comments, { memory: { ...memory }, now: NOW + STALL_UNTOLD_RELEASE_MS });
  assert.equal(atTwoN.orders.filter((o) => o.release).length, 1, "2N: a holder that cannot be told for that long is not working on the row either -- the work is kept");
  assert.equal(STALL_UNTOLD_RELEASE_MS, 2 * STALL_INTERVAL_MS);
});

test("#2470 a move just AFTER the nudge, then quiet again for N, is a NEW first reading (a nudge), never a release on the old nudge", () => {
  // The move is old enough that the row is stalled AGAIN, so the cheap "moving" exit does not hide the case: only the reading's own
  // `nudgedAt > lastMoveAt` separates a release from a fresh nudge here.
  const memory = { "2407": { session: "worker-7", nudgedAt: NOW } };
  const later = NOW + STALL_INTERVAL_MS + 5 * MIN;
  const oneMinuteAfterTheNudge = (later - (NOW + MIN)) / MIN;
  const got = tickWith({ commit: oneMinuteAfterTheNudge }, [claim(N_MIN * 4)], { memory: { ...memory }, now: later, ledger: nudgeDelivered(NOW, NOW + MIN) });
  assert.deepEqual(got.orders.filter((o) => o.release), [], "something moved after the nudge: the old nudge is not a first half of anything");
  assert.equal(got.orders.length, 1, "and the row IS stalled again, so it is nudged afresh");
  assert.match(got.orders[0].causeKey, new RegExp(`nudge-${later}$`), "with a NEW key, one per stall episode");
  const control = tickWith({ commit: null }, [claim(N_MIN * 4)], { memory: { ...memory }, now: later, ledger: nudgeDelivered(NOW, NOW + MIN) });
  assert.equal(control.orders.filter((o) => o.release).length, 1, "CONTROL: with no move after the nudge (and the nudge delivered) it IS the second reading");
});

test("#2470 a comment or a changed file after the nudge also cancels the release, and a nudge from a DIFFERENT holder is not this holder's", () => {
  const memory = { "2407": { session: "worker-7", nudgedAt: NOW } };
  const later = NOW + STALL_INTERVAL_MS + MIN;
  const base = [claim(N_MIN * 3)];
  const ledger = nudgeDelivered(NOW, NOW + MIN);
  assert.equal(tickWith({ commit: null }, base, { memory: { ...memory }, now: later, ledger }).orders.filter((o) => o.release).length, 1, "control");
  assert.equal(tickWith({ commit: null }, [...base, said(90, "a11ign-ai-workers", "still on it", later)], { memory: { ...memory }, now: later, ledger }).orders.length, 0, "a comment");
  assert.equal(tickWith({ dirty: [{ file: "a.mjs", ago: 90 }] }, base, { memory: { ...memory }, now: later, ledger }).orders.length, 0, "a file");
  const other = { "2407": { session: "worker-9", nudgedAt: NOW } };
  const fresh = tickWith({ commit: null }, base, { memory: { ...other }, now: later, ledger });
  assert.equal(fresh.orders.filter((o) => o.release).length, 0, "another session's nudge on the row is not this one's second reading");
  assert.equal(fresh.orders.length, 1, "it is a FIRST reading: a nudge");
});

test("#2470 a stall release that was not PERFORMED is emitted again as a release, never as a fresh first reading", () => {
  const memory = new StallMemory({ "2407": { session: "worker-7", nudgedAt: ago(130) } });
  const comments = [claim(N_MIN * 3)];
  const ledger = nudgeDelivered(ago(130), ago(125));
  const first = tickWith({ commit: null }, comments, { memory, ledger });
  assert.equal(first.orders[0].release!.why, "stalled");
  assert.deepEqual(Object.keys(memory.read()), ["2407"], "the nudge memory SURVIVES the release order: wake may fail to perform it");
  const second = tickWith({ commit: null }, comments, { memory, now: NOW + 2 * MIN, ledger });
  assert.equal(second.orders.length, 1);
  assert.equal(second.orders[0].release!.why, "stalled", "the retry is a release again, not a nudge and another two hours");
  // ...and once the release is PERFORMED the row is unclaimed, so it is no longer read and the memory goes.
  const gone = tickWith({ commit: null }, comments, { memory, now: NOW + 4 * MIN, rows: [], ledger });
  assert.deepEqual([gone.orders, Object.keys(memory.read())], [[], []]);
});

test("#2470 the nudge memory is dropped for a row that is no longer claimed, released or moving -- and only a NUDGE writes it", () => {
  const facts = (n: number) => ({ row: n, session: "worker-7" }) as unknown as Facts;
  const before = { "1": { session: "worker-7", nudgedAt: 5 }, "2": { session: "worker-7", nudgedAt: 6 } };
  const after = nextStallState(before, [
    { facts: facts(1), reading: { kind: "moving", lastMoveAt: 1 } },
    { facts: facts(2), reading: { kind: "nudged", nudgedAt: 6, deliveredAt: null, lastMoveAt: 1 } },
    { facts: facts(3), reading: { kind: "nudge", lastMoveAt: 1, idleMs: 1 } },
  ], 99);
  assert.deepEqual(after, { "2": { session: "worker-7", nudgedAt: 6 }, "3": { session: "worker-7", nudgedAt: 99 } });
  assert.equal(nextStallState({}, [{ facts: facts(1), reading: { kind: "moving", lastMoveAt: 1 } }], 9).constructor, Object);
});

// --- Done-when 11(f): the clock never starts before the restart

test("#2470 (11f) the no-progress clock starts no earlier than the restart: a session the outage silenced is not nudged, and not released", () => {
  const old = [claim(N_MIN * 4)];
  assert.equal(tickWith({ commit: null }, old).orders.length, 1, "control: with no restart in view the row IS nudged");
  const restarted = tickWith({ commit: null }, old, { restartAt: ago(10) });
  assert.deepEqual(restarted.orders, [], "10 minutes after the restart there is nothing to nudge: the gate itself caused the silence");
  // A nudge already sent BEFORE the restart is not a first half of anything: the restart is a move after it.
  const memory = { "2407": { session: "worker-7", nudgedAt: ago(N_MIN * 2) } };
  const afterRestart = tickWith({ commit: null }, old, { memory: { ...memory }, restartAt: ago(30) });
  assert.deepEqual(afterRestart.orders.filter((o) => o.release), [], "released 0 times inside the first N minutes after the restart");
  const wellAfter = tickWith({ commit: null }, old, { memory: { ...memory }, restartAt: ago(N_MIN + 5) });
  assert.equal(wellAfter.orders.length, 1, "and N minutes after the restart with nothing moved it is a first reading again (a nudge), never a release on the old nudge");
  assert.equal(wellAfter.orders.some((o) => o.release), false);
});

// --- Done-when 8: a BLOCKED claim with no unpushed work is released; one with unpushed work is not

// --- Done-when 10: a merged pull request ends its instance and asks product-manager

// --- Done-when 1 & 3 (#2747): the session's EXISTENCE, read from herdr's own listing, as a fact the gate needs

// --- (#2863) a holder LISTED but holding no agent reads as absent

// --- (#3048) a GONE holder with an OPEN pull request: released, and HELD for `product-manager`, never returned to the pool

// --- the reading, directly

// --- git-level facts

// --- Done-when 7: a release KEEPS the work, and the next instance starts in it
//
// THE THREE POSITIVE CONTROLS the row names, each beside the CONTROL that shows its fixture would have caught the defect: the same
// release WITHOUT `keepWorktree` removes the clean tree and refuses over the dirty one, which is exactly what the row measured.

// --- #2748: re-claiming a row under the SAME session name -- the ordinary claim command, not `--adopt=`,
// hitting its own predecessor's stamped tree

// --- #2842: the SAME-NAME respawn over its predecessor's CLEAN tree needs no predecessor-gone record
// REAL git on a scratch origin + clone + worktree, because a clean-check that reads only one of the four ways is exactly what a fake
// `run` cannot catch: each way below is broken alone, and each must be refused for ITS OWN named reason and no other.

// --- Done-when 4, 5, 6, 8, 10: the release, PERFORMED

// --- Done-when 7 (b): the respawn STARTS in the kept tree

// --- Done-when 9: an INTERRUPTED pane is a stall the gate can see
//
// HOW A PANE'S LAST LINE IS OBTAINED, said first because the row asked for it before anything else: `herdr --session org agent read <name>
// --source recent --lines 40` -- the agent's own recent terminal OUTPUT, addressed by label, one process per idle session, ~5 ms. NOT
// `agent list`'s `agent_status` (which reports `idle` for an interrupted pane, the very thing this exists for) and NOT `--source detection`
// (herdr's classifier's excerpt). The pane's bottom is Claude Code's input box (a rule, `❯`, a rule) and a status footer, so "the last line"
// is the last non-empty line ABOVE the box. NOT SEEN LIVE: no pane was interrupted while this was written, so the needle is the row's own
// quotation (`INTERRUPTED_TEXT`), pinned here against a layout copied from a real idle pane read at 2026-09-25T15:5xZ.

// --- #2745: a Claude Code thrash-guard stop reaches the gate as a DISTINCT signal, and is never answered with the same order

// --- Done-when 11: a delivery a restart killed is UNDELIVERED, and is re-sent

// --- the REAL git and filesystem: the fakes above answer any argv, which is how an invalid one shipped once

// --- the tick, driven through its ENTRY: a release that does not land is not a quiet tick

// --- the review's findings, each pinned

// --- #2864: a kept record whose tree was later removed is dropped, and a merged leftover branch with it

// --- #3075: a claim whose pull request is open in ANOTHER tracked repository is not one that holds nothing built

// --- #3076: a release names a pull request in another tracked repository by its KEY and number

// --- (#4017) an idle holder whose OWN pull request is younger than the clock's interval is waiting on the review the org owes

// --- (agent-org#743, a11ign#4437) a holder idle on a RED pull request is told, and three unanswered nudges release it

