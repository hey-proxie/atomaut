/**
 * Split out of `src/worker-state.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, afterEach, test } from "node:test";
import { claimRecordComment } from "./row-claim.ts";
import { ANSWER_PREFIX } from "./project-vocabulary.ts";
import { VERIFIED_CLOSE_MINUTES, verifiedCloseOrder } from "./idle-claimant.ts";
import { readClaim, type ClaimFacts } from "./claim-stall/stall-causes-and-claim-readings.ts";
import type { ItemRef } from "./ticket-port/port.ts";
import {
  DEFAULT_ANSWERER, WORKER_STATE_DIR, applyBlocked, declarationReading, closingComment,
  ghRowLook, parseDeclaration, parseMet, readDeclarations, resolveBlockedRow, resolveDone,
  splitArgs,
} from "./worker-state.ts";
import { forgetActivation } from "./plugins/active.ts";
import { fakeRow } from "./plugins/fakes/code-host-rows.ts";

import {
  CLAIM_LABEL, DONE_WHEN, MIN, NO_RUN, ON_OPEN, READ_AT, T0, TRACKERS, WRITTEN_EDGE, blockedOn,
  byNumber, claimedNothing, cleanup, closeFacts, closeWith, countingHost, ctx, decl, doneRead,
  fakeWriter, noteAt, readingCtx, reads, refusalNamed, refusalOfClose, refusingWriter, resolve,
  resolveClose, resolveOn, runMain, whyOf, writableHost,
} from "./worker-state.test.support.ts";

afterEach(() => forgetActivation());

after(() => { for (const dir of cleanup) rmSync(dir, { recursive: true, force: true }); });

test("NEGATIVE CONTROL: `blocked 12 --on 12` is REFUSED as the row itself, and nothing is labelled (twin: `--on 7` is accepted)", () => {
  assert.equal(refusalNamed(resolveOn("12", "12", ON_OPEN))?.refused, "on-self");
  assert.ok("declaration" in resolveOn("12", "7", ON_OPEN));
});

test("NEGATIVE CONTROL: a failed edge write FALLS BACK to the label, so the worker is never blocked with nobody told (twin: the edge that succeeds labels nothing)", () => {
  const label = `${ANSWER_PREFIX}${DEFAULT_ANSWERER}`;
  const result = resolveOn("12", "7", ON_OPEN);
  assert.ok("declaration" in result);
  const refused = writableHost("a11ign/agent-org");
  const refusedAttempts: { ref: ItemRef; blocker: ItemRef }[] = [];
  const edgeRefused = applyBlocked(result.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: refusingWriter(refusedAttempts) });
  assert.deepEqual(refusedAttempts, [WRITTEN_EDGE], "the edge was attempted, once, and refused");
  assert.deepEqual(refused.world.rows.get(12)!.labels, [label], "the label is applied after the edge is refused");
  assert.equal(edgeRefused.declaration.to, DEFAULT_ANSWERER, "the declaration on disk is the labelled one, owed by the default answerer");
  assert.equal(edgeRefused.declaration.on, undefined, "and it carries no edge the gate would read as a block nobody answers");
  assert.match(edgeRefused.lines.join("\n"), /could not write the blockedBy edge on #7 of a11ign\/agent-org .*labelled instead/);

  const edgeOk = writableHost("a11ign/agent-org");
  const okEdges: { ref: ItemRef; blocker: ItemRef }[] = [];
  const ok = applyBlocked(result.declaration, { gh: NO_RUN, tracker: "a11ign/agent-org", answerPrefix: ANSWER_PREFIX, writer: fakeWriter(okEdges) });
  assert.deepEqual(edgeOk.world.rows.get(12)!.labels, [], "twin: when the edge is written, no label is applied");
  assert.deepEqual(okEdges, [WRITTEN_EDGE], "twin: and the edge is the one written");
  assert.equal(ok.declaration.on, 7);
});

test("NEGATIVE CONTROL: the gate reads a holder BLOCKED by `--on` the way the shipped decider does: released when nothing is built, HOLDING while it has dirty files or unpushed commits (twin: the same claim with no edge is read by the clock)", () => {
  const claim = (work: ReturnType<ClaimFacts["work"]>, blockedBy: number[]): ClaimFacts => ({
    row: 12, session: "worker-agent-org-12", claimedAt: T0, branch: "agent/x", worktree: "/w", comment: null, commit: () => null, push: () => null,
    file: () => null, work: () => work, openPrs: 0, mergedPr: null, waiting: null, blockedBy,
  });
  const ctx = { now: T0 + 60 * MIN, restartAt: null, agents: null, nudge: null, goneSince: null, idleSince: null };
  const clean = { state: "none" as const, dirty: 0, unpushed: 0 };
  const dirty = { state: "at-risk" as const, dirty: 2, unpushed: 1 };

  const released = readClaim(claim(clean, [7]), ctx);
  assert.ok(released.kind === "release" && released.why === "blocked", JSON.stringify(released));
  assert.deepEqual(released.kind === "release" ? released.edges : null, [7], "the edge is the reason, and it is the one written");
  assert.equal(readClaim(claim(dirty, [7]), ctx).kind, "holding", "a dirty holder is HELD, not released by the edge");
  const plain = readClaim(claim(clean, []), ctx);
  assert.ok(!(plain.kind === "release" && plain.why === "blocked"), `twin: with no edge the same clean claim is not read as blocked (${JSON.stringify(plain)})`);
});

test("`--on` names a row by its tracker key, and an undeclared key is REFUSED by name, as the held row is", () => {
  const keyed = resolveOn("12", "agent-org#7", ON_OPEN);
  assert.ok("declaration" in keyed && keyed.declaration.onRepo === "a11ign/agent-org");
  const undeclared = refusalNamed(resolveOn("12", "lab#7", ON_OPEN));
  assert.equal(undeclared?.refused, "unknown-tracker");
});

test("no row of that number, and a row that could not be read, are REFUSED by name and neither is read as `closed` or `absent` for the other", () => {
  assert.equal(refusalNamed(resolve("999", {}))?.refused, "no-such-row");
  const throwing = resolveBlockedRow(blockedOn("460"), { trackers: TRACKERS, look: () => { throw new Error("HTTP 502"); }, sessionLabel: CLAIM_LABEL });
  const refusal = refusalNamed(throwing);
  assert.equal(refusal?.refused, "unreadable-row");
  assert.ok(refusal?.why.includes("HTTP 502"), refusal?.why);
  const { world } = writableHost("a11ign/agent-org");
  world.failures.set("rowWithCommentsOf", new Error("gh issue view of #460 of a11ign/a11ign carried no comments field, so no ruling can be read"));
  const noComments = resolveBlockedRow(blockedOn("460"), { trackers: TRACKERS, look: ghRowLook(NO_RUN), sessionLabel: CLAIM_LABEL });
  assert.equal(refusalNamed(noComments)?.refused, "unreadable-row", "a row the code host could not read in full (no comments field: no ruling could be read) refuses the row, so nothing is labelled");
});

test("`ghRowLook` asks the code host for the row (state, labels, comments, body): a row it holds as the look reads it, no such issue as null, and any other refusal thrown", () => {
  const { world } = writableHost("a11ign/a11ign", {});
  world.rows.set(460, fakeRow(world, 460, { state: "CLOSED", labels: ["x"], body: "B", comments: [{ id: 41, body: "b", createdAt: "2026-10-10T08:00:00Z" }] }));
  world.rows.set(461, fakeRow(world, 461));
  assert.deepEqual(ghRowLook(NO_RUN)("a11ign/a11ign", 460), { state: "CLOSED", labels: ["x"], comments: [{ id: "41", url: "https://github.com/a11ign/a11ign/issues/460#issuecomment-41", body: "b", createdAt: "2026-10-10T08:00:00Z" }], body: "B" });
  assert.deepEqual(ghRowLook(NO_RUN)("a11ign/a11ign", 461), { state: "OPEN", labels: [], comments: [], body: "" });
  assert.equal(ghRowLook(NO_RUN)("a11ign/a11ign", 9999), null, "no such issue");
  world.failures.set("rowWithCommentsOf", new Error("HTTP 502"));
  assert.throws(() => ghRowLook(NO_RUN)("a11ign/a11ign", 460), /HTTP 502/);
});

test("a `blocked` declaration for the row of ANOTHER repository does not excuse this claim (twin: its own repository does)", () => {
  const own = { ...decl({ state: "blocked", pr: undefined, row: 460, to: DEFAULT_ANSWERER }), repo: "a11ign/agent-org" };
  assert.equal(declarationReading(own, ctx({ answersOwed: [DEFAULT_ANSWERER], repo: "a11ign/agent-org" })).kind, "excused");
  assert.equal(declarationReading(own, ctx({ answersOwed: [DEFAULT_ANSWERER], repo: "a11ign/a11ign" })).kind, "lapsed", "row 460 of a11ign/a11ign is another row");
  assert.equal(declarationReading({ ...own, repo: undefined }, ctx({ answersOwed: [DEFAULT_ANSWERER], repo: "a11ign/a11ign" })).kind, "excused", "a declaration written before the repository was recorded is read as before");
});

test("POSITIVE CONTROL (a): `done` on a `Claimed-nothing:` claim with every Done-when item read as met is EXCUSED, and the reading is named (twin: no reading named is lapsed)", () => {
  assert.deepEqual(declarationReading(doneRead([READ_AT(1), READ_AT(2)]), readingCtx()), { kind: "excused", state: "done", why: "the reading is recorded and the row is closed" });
  assert.equal(declarationReading(doneRead(), readingCtx()).kind, "lapsed", "the twin: the same `done` with no reading says nothing was read, so it is not an excuse");
});

test("POSITIVE CONTROL (b): one Done-when item left unmet is LAPSED, naming the item (twin: the same reading with both items is excused)", () => {
  const one = declarationReading(doneRead([READ_AT(1)]), readingCtx());
  assert.equal(one.kind, "lapsed");
  assert.match(whyOf(one), /Done-when 2 \(the close comment names each item\)/);
  assert.doesNotMatch(whyOf(one), /Done-when 1 /, "item 1 is read, so it is not named");
  assert.equal(declarationReading(doneRead([READ_AT(1), READ_AT(2)]), readingCtx()).kind, "excused");
});

test("NEGATIVE CONTROL (c): `done` on a claim WITH a pull request reads exactly as before, and a reading does not stand in for the merge (twin: the merged one is excused)", () => {
  const open = readingCtx({ nothing: false, ownPrs: [{ number: 9001 }] });
  const withPr = declarationReading(doneRead([READ_AT(1), READ_AT(2)]), open);
  assert.equal(withPr.kind, "lapsed");
  assert.equal(whyOf(withPr), "the row is still open and no pull request of it has merged", "the same sentence as today");
  assert.equal(declarationReading(doneRead([READ_AT(1), READ_AT(2)]), readingCtx({ nothing: false, mergedPr: { number: 9001 } })).kind, "excused");
  assert.equal(declarationReading(doneRead([READ_AT(1), READ_AT(2)]), readingCtx({ nothing: true, mergedPr: null })).kind, "excused", "the reading's own claim, not a merge, is what excuses it");
});

test("the reading is for the row the claim holds: a reading of ANOTHER row lapses, and a claim with no Done-when items has nothing to read as met", () => {
  const other = { ...doneRead([READ_AT(1), READ_AT(2)]), row: 999 };
  assert.match(whyOf(declarationReading(other, readingCtx())), /it names #999, and the row you hold is #460/);
  assert.match(whyOf(declarationReading(doneRead([READ_AT(1)]), readingCtx({ doneWhen: [] }))), /has no Done-when items/);
});

test("`done <row> --met=<item>:<comment>,...` is accepted; the bare `done` is as before; each malformed form is REFUSED by name (twin: the well-formed one is accepted)", () => {
  const refusedAs = (result: ReturnType<typeof parseDeclaration>): string | null => ("refused" in result ? result.refused.refused : null);
  const read = parseDeclaration(["done", "1536"], { session: "worker-9", now: T0, met: "1:IC_1,2:IC_2" });
  assert.ok("declaration" in read);
  assert.deepEqual(read.declaration, { session: "worker-9", state: "done", at: T0, row: 1536, met: [{ item: 1, comment: "IC_1" }, { item: 2, comment: "IC_2" }] });
  const keyed = parseDeclaration(["done", "agent-org#1536"], { session: "worker-9", now: T0, met: "1:IC_1" });
  assert.ok("declaration" in keyed && keyed.declaration.rowKey === "agent-org" && keyed.declaration.row === 1536);
  assert.deepEqual(parseDeclaration(["done"], { session: "worker-9", now: T0 }), { declaration: { session: "worker-9", state: "done", at: T0 } }, "the bare `done` is unchanged");
  assert.equal(refusedAs(parseDeclaration(["done", "1536"], { session: "worker-9", now: T0 })), "missing-met", "a row with no reading is not a close");
  assert.equal(refusedAs(parseDeclaration(["done", "1536"], { session: "worker-9", now: T0, met: "1" })), "bad-met");
  assert.equal(refusedAs(parseDeclaration(["done", "1536"], { session: "worker-9", now: T0, met: "0:IC_1" })), "bad-met", "items start at 1");
  assert.equal(refusedAs(parseDeclaration(["done", "1536"], { session: "worker-9", now: T0, met: "1:IC_1,1:IC_2" })), "bad-met", "an item is read once");
  assert.equal(refusedAs(parseDeclaration(["done"], { session: "worker-9", now: T0, met: "1:IC_1" })), "missing-row");
  assert.equal(refusedAs(parseDeclaration(["done", "1536", "extra"], { session: "worker-9", now: T0, met: "1:IC_1" })), "unexpected-argument");
  assert.equal(refusedAs(parseDeclaration(["done", "x"], { session: "worker-9", now: T0, met: "1:IC_1" })), "bad-row");
  assert.equal(refusedAs(parseDeclaration(["waiting-ci", "9001"], { session: "worker-9", now: T0, met: "1:IC_1" })), "unexpected-argument", "`--met` is `done`'s and no other state's");
  assert.deepEqual(parseMet("1:https://x/y#issuecomment-1"), { met: [{ item: 1, comment: "https://x/y#issuecomment-1" }] }, "the URL's own colon stays in the comment");
});

test("`--met` is one of the flags, in both spellings (twin: a fifth flag is still unknown)", () => {
  assert.deepEqual(splitArgs(["done", "1536", "--met=1:IC_1"]).flags, { met: "1:IC_1" });
  assert.deepEqual(splitArgs(["done", "1536", "--met", "1:IC_1"]).flags, { met: "1:IC_1" });
  assert.deepEqual(splitArgs(["done", "--color=red"]).unknown, ["--color=red"]);
});

test("POSITIVE CONTROL: a row claimed `Claimed-nothing:` closes on a reading that names every Done-when item and the comment holding it (twin: the same reading with item 2 left out is refused, naming it)", () => {
  const closed = resolveClose("1:IC_1,2:IC_2", [claimedNothing(), ...reads]);
  assert.ok("declaration" in closed, JSON.stringify(closed));
  assert.deepEqual(closed.declaration.met, [{ item: 1, comment: "u1" }, { item: 2, comment: "u2" }], "the comment URLs are what the closing comment cites");
  assert.equal(closed.declaration.repo, "a11ign/a11ign");
  const partial = resolveClose("1:IC_1", [claimedNothing(), ...reads]);
  assert.equal(refusalOfClose(partial)?.refused, "unmet-done-when");
  assert.match(refusalOfClose(partial)?.why ?? "", /Done-when 2 \(the close comment names each item\) has no reading/);
});

test("NEGATIVE CONTROLS: a close is REFUSED by name when the claim has a pull request, when a comment named is not on the row, and when an item is not an item (twin: each accepted form above)", () => {
  assert.ok("declaration" in resolveClose("1:IC_1,2:IC_2", [claimedNothing(), ...reads]), "the control: this one is accepted");
  const withPr = byNumber({ "a11ign/a11ign#1536": { state: "OPEN", labels: [CLAIM_LABEL], body: "", comments: [{ ...claimedNothing(), body: claimRecordComment({ session: "worker-agent-org-1536", branch: "agent/x", worktree: "/w" }) }, ...reads] } });
  const parsed = closeWith("1:IC_1,2:IC_2");
  assert.ok("declaration" in parsed);
  assert.equal(refusalOfClose(resolveDone(parsed.declaration, { trackers: TRACKERS, look: withPr, sessionLabel: CLAIM_LABEL, doneWhenOf: () => DONE_WHEN }))?.refused, "no-claim");
  assert.equal(refusalOfClose(resolveClose("1:IC_1,2:IC_9", [claimedNothing(), ...reads]))?.refused, "unknown-comment", "IC_9 is not a comment on the row");
  assert.equal(refusalOfClose(resolveClose("1:IC_1,3:IC_2", [claimedNothing(), ...reads]))?.refused, "bad-met", "the row has two items");
  assert.equal(refusalOfClose(resolveClose("1:IC_1,2:IC_2", []))?.refused, "no-claim", "no claim at all is not a reading's to close");
});

test("the closing comment names each Done-when item and the comment that holds its reading, so the close can be checked", () => {
  const text = closingComment("worker-agent-org-1536", DONE_WHEN, [READ_AT(1), READ_AT(2)]);
  assert.match(text, /^Closed by `worker-agent-org-1536`/);
  assert.match(text, /1\. the gate reads the reading — read as met in https:\/\/github\.com\/a11ign\/agent-org\/issues\/1536#issuecomment-1$/m);
  assert.match(text, /2\. the close comment names each item — read as met in https:\/\/github\.com\/a11ign\/agent-org\/issues\/1536#issuecomment-2$/m);
});

test("POSITIVE CONTROL (d): an idle claimant's VERIFIED note 16 minutes old orders the row closed, to `product-manager`, naming the note (twin: at 14 minutes it does not)", () => {
  assert.equal(VERIFIED_CLOSE_MINUTES, 15);
  const order = verifiedCloseOrder(closeFacts(), { now: T0 });
  assert.deepEqual(order && { kind: order.kind, row: order.row, to: order.to, note: order.note, claimant: order.claimant }, { kind: "close", row: 1536, to: "product-manager", note: "note-16", claimant: "worker-agent-org-1536" });
  assert.equal(verifiedCloseOrder(closeFacts({ comments: [noteAt(14)] }), { now: T0 }), null, "the twin: 14 minutes has not stood long enough");
});

test("the detector's other conditions each hold it back: the row is not in progress, the claimant is not idle, the note is not the claimant's, is older than the claim, or does not say VERIFIED (twins: each accepted)", () => {
  assert.equal(verifiedCloseOrder(closeFacts({ labels: [] }), { now: T0 }), null, "a row that is not in progress is not the gate's to close");
  assert.equal(verifiedCloseOrder(closeFacts({ idleSince: null }), { now: T0 }), null, "a claimant that is working is not idle");
  assert.equal(verifiedCloseOrder(closeFacts({ comments: [noteAt(16, "VERIFIED", "someone-else")] }), { now: T0 }), null, "another account's note is not the claimant's");
  assert.equal(verifiedCloseOrder(closeFacts({ comments: [noteAt(70)] }), { now: T0 }), null, "a note from before the claim is an earlier claim's");
  assert.equal(verifiedCloseOrder(closeFacts({ comments: [noteAt(16, "looks good")] }), { now: T0 }), null, "a note that says nothing of verified is not a reading");
  assert.ok(verifiedCloseOrder(closeFacts({ comments: [noteAt(16, "Done-when items 1 and 2 met")] }), { now: T0 }), "the Done-when reading counts too");
});

test("`main` writes a declaration that reads nothing of GitHub on a code host that has no rows, and never asks the host for them", async () => {
  const { loads, dir, restore } = countingHost();
  try {
    const out = await runMain(["waiting-ci", "123", "--session=worker-9"]);
    assert.equal(out.code, 0, `declared: ${out.stderr}`);
    assert.equal(loads(), 0, "the code host's rows were not asked for: a declaration that makes no GitHub call must not need the host to load");
    assert.equal(readDeclarations(`${dir}/${WORKER_STATE_DIR}`)?.byClaimant.size, 1, "and the declaration is on disk");
  } finally {
    restore();
  }
});

test("`main` asks the code host for its rows the moment a declaration needs GitHub: `blocked` reads its row, and says so by name when the host has none", async () => {
  const { loads, dir, restore } = countingHost();
  try {
    const out = await runMain(["blocked", "460", "why", "--session=worker-9"]);
    assert.ok(loads() >= 1, "the row was read through the code host, so its rows were asked for");
    assert.equal(out.code === 0, false, "and a host with no rows is not a declaration");
    assert.equal(readDeclarations(`${dir}/${WORKER_STATE_DIR}`)?.byClaimant.size ?? 0, 0, "nothing is on disk");
  } finally {
    restore();
  }
});
