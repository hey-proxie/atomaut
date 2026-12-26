import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { claimRecordComment } from "../row-claim-program.ts";
import { VERIFIED_CLOSE_MINUTES, verifiedCloseOrder } from "../claims/idle-claimant.ts";
import { DEFAULT_ANSWERER, WORKER_STATE_DIR, declarationReading, closingComment, ghRowLook, parseDeclaration, parseMet, readDeclarations, resolveBlockedRow, resolveDone, splitArguments, type ClaimContext, type Declaration, type RowComment, type DoneWhenReading, type DeclarationReading } from "../agents/worker-state.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "../host/host-config.ts";
import { CLAIM_LABEL, MIN, NO_RUN, T0, TRACKERS, blockedOn, byNumber, claimContextOf, declarationOf, reads, refusalNamed, refusalOfClose, resolve, runMain, scratch, writableHost } from "./worker-state.test.support.ts";
import type { CountingHost, LoadCount } from "./done-close.types.ts";

afterEach(() => forgetActivation());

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
  const own = { ...declarationOf({ state: "blocked", pr: undefined, row: 460, to: DEFAULT_ANSWERER }), repo: "a11ign/agent-org" };
  assert.equal(declarationReading(own, claimContextOf({ answersOwed: [DEFAULT_ANSWERER], repo: "a11ign/agent-org" })).kind, "excused");
  assert.equal(declarationReading(own, claimContextOf({ answersOwed: [DEFAULT_ANSWERER], repo: "a11ign/a11ign" })).kind, "lapsed", "row 460 of a11ign/a11ign is another row");
  assert.equal(declarationReading({ ...own, repo: undefined }, claimContextOf({ answersOwed: [DEFAULT_ANSWERER], repo: "a11ign/a11ign" })).kind, "excused", "a declaration written before the repository was recorded is read as before");
});

const DONE_WHEN = ["the gate reads the reading", "the close comment names each item"];

const READ_AT = (item: number) => ({ item, comment: `https://github.com/a11ign/agent-org/issues/1536#issuecomment-${item}` });

/** Both Done-when items read as met, each by its own comment. */
const BOTH_READ = [READ_AT(1), READ_AT(2)];

/** Only the first Done-when item read as met. */
const ONE_READ = [READ_AT(1)];

const readingContext = (over: Partial<ClaimContext> = {}): ClaimContext => claimContextOf({ nothing: true, doneWhen: DONE_WHEN, ...over });

const doneRead = (met?: DoneWhenReading[]): Declaration => declarationOf({ state: "done", pr: undefined, ...(met === undefined ? {} : { row: 460, met }) });

const whyOf = (reading: DeclarationReading): string => ("why" in reading ? reading.why : "");

test("POSITIVE CONTROL (a): `done` on a `Claimed-nothing:` claim with every Done-when item read as met is EXCUSED, and the reading is named (twin: no reading named is lapsed)", () => {
  assert.deepEqual(declarationReading(doneRead(BOTH_READ), readingContext()), { kind: "excused", state: "done", why: "the reading is recorded and the row is closed" });
  assert.equal(declarationReading(doneRead(), readingContext()).kind, "lapsed", "the twin: the same `done` with no reading says nothing was read, so it is not an excuse");
});

test("POSITIVE CONTROL (b): one Done-when item left unmet is LAPSED, naming the item (twin: the same reading with both items is excused)", () => {
  const one = declarationReading(doneRead(ONE_READ), readingContext());
  assert.equal(one.kind, "lapsed");
  assert.match(whyOf(one), /Done-when 2 \(the close comment names each item\)/);
  assert.doesNotMatch(whyOf(one), /Done-when 1 /, "item 1 is read, so it is not named");
  const both = declarationReading(doneRead(BOTH_READ), readingContext());
  assert.equal(both.kind, "excused");
});

test("NEGATIVE CONTROL (c): `done` on a claim WITH a pull request reads exactly as before, and a reading does not stand in for the merge (twin: the merged one is excused)", () => {
  const open = readingContext({ nothing: false, ownPrs: [{ number: 9001, reviewDecision: null }] });
  const withPr = declarationReading(doneRead(BOTH_READ), open);
  assert.equal(withPr.kind, "lapsed");
  assert.equal(whyOf(withPr), "the row is still open and no pull request of it has merged", "the same sentence as today");
  const merged = readingContext({ nothing: false, mergedPr: { number: 9001 } });
  assert.equal(declarationReading(doneRead(BOTH_READ), merged).kind, "excused");
  const mergedNothing = readingContext({ nothing: true, mergedPr: null });
  assert.equal(declarationReading(doneRead(BOTH_READ), mergedNothing).kind, "excused", "the reading's own claim, not a merge, is what excuses it");
});

test("the reading is for the row the claim holds: a reading of ANOTHER row lapses, and a claim with no Done-when items has nothing to read as met", () => {
  const other = { ...doneRead(BOTH_READ), row: 999 };
  const otherWhy = whyOf(declarationReading(other, readingContext()));
  assert.match(otherWhy, /it names #999, and the row you hold is #460/);
  const noItems = readingContext({ doneWhen: [] });
  const noItemsReading = declarationReading(doneRead(ONE_READ), noItems);
  assert.match(whyOf(noItemsReading), /has no Done-when items/);
});

test("`done <row> --met=<item>:<comment>,...` is accepted; the bare `done` is as before; each malformed form is REFUSED by name (twin: the well-formed one is accepted)", () => {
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

/**
 * The refusal's name a parse gives, or `null` when it makes a declaration.
 * @param result the outcome of parsing the command line
 */
const refusedAs = (result: ReturnType<typeof parseDeclaration>): string | null => ("refused" in result ? result.refused.refused : null);

test("`--met` is one of the flags, in both spellings (twin: a fifth flag is still unknown)", () => {
  assert.deepEqual(splitArguments(["done", "1536", "--met=1:IC_1"]).flags, { met: "1:IC_1" });
  assert.deepEqual(splitArguments(["done", "1536", "--met", "1:IC_1"]).flags, { met: "1:IC_1" });
  assert.deepEqual(splitArguments(["done", "--color=red"]).unknown, ["--color=red"]);
});

const claimedNothing = (): RowComment => ({ id: "IC_0", url: "u0", body: claimRecordComment({ session: "worker-agent-org-1536", nothing: "no pull request: the reading closes it" }), createdAt: new Date(T0 - 60 * MIN).toISOString() });

const readsOf = (comments: RowComment[], body = "") => byNumber({ "a11ign/a11ign#1536": { state: "OPEN", labels: [CLAIM_LABEL], body, comments } });

const closeWith = (met: string) => parseDeclaration(["done", "1536"], { session: "worker-agent-org-1536", now: T0, met });

const resolveClose = (met: string, comments: RowComment[]) => {
  const parsed = closeWith(met);
  assert.ok("declaration" in parsed);
  return resolveDone(parsed.declaration, { trackers: TRACKERS, look: readsOf(comments), sessionLabel: CLAIM_LABEL, doneWhenOf: () => DONE_WHEN });
};

/** A claim with no pull request, and the two readings of the test fixture. */
const CLAIMED_NOTHING_WITH_READS = [claimedNothing(), ...reads];

test("POSITIVE CONTROL: a row claimed `Claimed-nothing:` closes on a reading that names every Done-when item and the comment holding it (twin: the same reading with item 2 left out is refused, naming it)", () => {
  const closed = resolveClose("1:IC_1,2:IC_2", CLAIMED_NOTHING_WITH_READS);
  assert.ok("declaration" in closed, JSON.stringify(closed));
  assert.deepEqual(closed.declaration.met, [{ item: 1, comment: "u1" }, { item: 2, comment: "u2" }], "the comment URLs are what the closing comment cites");
  assert.equal(closed.declaration.repo, "a11ign/a11ign");
  const partial = resolveClose("1:IC_1", CLAIMED_NOTHING_WITH_READS);
  assert.equal(refusalOfClose(partial)?.refused, "unmet-done-when");
  assert.match(refusalOfClose(partial)?.why ?? "", /Done-when 2 \(the close comment names each item\) has no reading/);
});

test("NEGATIVE CONTROLS: a close is REFUSED by name when the claim has a pull request, when a comment named is not on the row, and when an item is not an item (twin: each accepted form above)", () => {
  assert.ok("declaration" in resolveClose("1:IC_1,2:IC_2", CLAIMED_NOTHING_WITH_READS), "the control: this one is accepted");
  const withPr = byNumber({ "a11ign/a11ign#1536": { state: "OPEN", labels: [CLAIM_LABEL], body: "", comments: [{ ...claimedNothing(), body: claimRecordComment({ session: "worker-agent-org-1536", branch: "agent/x", worktree: "/w" }) }, ...reads] } });
  const parsed = closeWith("1:IC_1,2:IC_2");
  assert.ok("declaration" in parsed);
  assert.equal(refusalOfClose(resolveDone(parsed.declaration, { trackers: TRACKERS, look: withPr, sessionLabel: CLAIM_LABEL, doneWhenOf: () => DONE_WHEN }))?.refused, "no-claim");
  const unknownComment = resolveClose("1:IC_1,2:IC_9", CLAIMED_NOTHING_WITH_READS);
  assert.equal(refusalOfClose(unknownComment)?.refused, "unknown-comment", "IC_9 is not a comment on the row");
  const twoItems = resolveClose("1:IC_1,3:IC_2", CLAIMED_NOTHING_WITH_READS);
  assert.equal(refusalOfClose(twoItems)?.refused, "bad-met", "the row has two items");
  const noClaim = resolveClose("1:IC_1,2:IC_2", []);
  assert.equal(refusalOfClose(noClaim)?.refused, "no-claim", "no claim at all is not a reading's to close");
});

test("the closing comment names each Done-when item and the comment that holds its reading, so the close can be checked", () => {
  const text = closingComment("worker-agent-org-1536", DONE_WHEN, BOTH_READ);
  assert.match(text, /^Closed by `worker-agent-org-1536`/);
  assert.match(text, /1\. the gate reads the reading — read as met in https:\/\/github\.com\/a11ign\/agent-org\/issues\/1536#issuecomment-1$/m);
  assert.match(text, /2\. the close comment names each item — read as met in https:\/\/github\.com\/a11ign\/agent-org\/issues\/1536#issuecomment-2$/m);
});

const noteAt = (minutesBefore: number, body = "VERIFIED: both items hold", login = "claimant-account") => ({ url: `note-${minutesBefore}`, body, createdAt: new Date(T0 - minutesBefore * MIN).toISOString(), author: { login } });

const closeFacts = (over: Partial<Parameters<typeof verifiedCloseOrder>[0]> = {}) => ({ row: 1536, labels: ["in-progress"], claimant: "worker-agent-org-1536", claim: { at: T0 - 60 * MIN, author: "claimant-account" }, comments: [noteAt(16)], idleSince: T0 - 30 * MIN, ...over });

test("POSITIVE CONTROL (d): an idle claimant's VERIFIED note 16 minutes old orders the row closed, to `product-manager`, naming the note (twin: at 14 minutes it does not)", () => {
  assert.equal(VERIFIED_CLOSE_MINUTES, 15);
  const order = verifiedCloseOrder(closeFacts(), { now: T0 });
  assert.deepEqual(order && { kind: order.kind, row: order.row, to: order.to, note: order.note, claimant: order.claimant }, { kind: "close", row: 1536, to: "product-manager", note: "note-16", claimant: "worker-agent-org-1536" });
  const fourteen = closeFacts({ comments: [noteAt(14)] });
  assert.equal(verifiedCloseOrder(fourteen, { now: T0 }), null, "the twin: 14 minutes has not stood long enough");
});

test("the detector's other conditions each hold it back: the row is not in progress, the claimant is not idle, the note is not the claimant's, is older than the claim, or does not say VERIFIED (twins: each accepted)", () => {
  assert.equal(verifiedCloseOrder(closeFacts({ labels: [] }), { now: T0 }), null, "a row that is not in progress is not the gate's to close");
  assert.equal(verifiedCloseOrder(closeFacts({ idleSince: null }), { now: T0 }), null, "a claimant that is working is not idle");
  const otherAccount = closeFacts({ comments: [noteAt(16, "VERIFIED", "someone-else")] });
  assert.equal(verifiedCloseOrder(otherAccount, { now: T0 }), null, "another account's note is not the claimant's");
  const beforeClaim = closeFacts({ comments: [noteAt(70)] });
  assert.equal(verifiedCloseOrder(beforeClaim, { now: T0 }), null, "a note from before the claim is an earlier claim's");
  const notVerified = closeFacts({ comments: [noteAt(16, "looks good")] });
  assert.equal(verifiedCloseOrder(notVerified, { now: T0 }), null, "a note that says nothing of verified is not a reading");
  const doneWhenReading = closeFacts({ comments: [noteAt(16, "Done-when items 1 and 2 met")] });
  assert.ok(verifiedCloseOrder(doneWhenReading, { now: T0 }), "the Done-when reading counts too");
});

/** A code host whose `rows` are read through a counter, and which has none: asking for them is the thing counted. Installed; the state directory is a shadow copy the test makes, so nothing real is written. */
function countingHost(): CountingHost {
  const directory = scratch("lazy-host");
  writeFileSync(join(directory, SHADOW_COPY_MARKER), "");
  const prior = process.env[SHADOW_STATE_DIR_ENV];
  process.env[SHADOW_STATE_DIR_ENV] = directory;
  const host = createFakeCodeHost();
  let loads = 0;
  const countRowsAsked = (): undefined => { loads += 1; return; };
  Object.defineProperty(host, "rows", { get: countRowsAsked });
  substituteCodeHost(host);
  return { loads: () => loads, directory, restore: () => { if (prior === undefined) delete process.env[SHADOW_STATE_DIR_ENV]; else process.env[SHADOW_STATE_DIR_ENV] = prior; rmSync(directory, { recursive: true, force: true }); } };
}

test("`main` writes a declaration that reads nothing of GitHub on a code host that has no rows, and never asks the host for them", async () => {
  const { loads, directory, restore } = countingHost();
  try {
    await assertDeclarationNeedsNoRows(loads, directory);
  } finally {
    restore();
  }
});

async function assertDeclarationNeedsNoRows(loads: LoadCount, directory: string): Promise<void> {
  const out = await runMain(["waiting-ci", "123", "--session=worker-9"]);
  assert.equal(out.code, 0, `declared: ${out.stderr}`);
  assert.equal(loads(), 0, "the code host's rows were not asked for: a declaration that makes no GitHub call must not need the host to load");
  assert.equal(readDeclarations(`${directory}/${WORKER_STATE_DIR}`)?.byClaimant.size, 1, "and the declaration is on disk");
}

test("`main` asks the code host for its rows the moment a declaration needs GitHub: `blocked` reads its row, and says so by name when the host has none", async () => {
  const { loads, directory, restore } = countingHost();
  try {
    await assertBlockedAsksForRows(loads, directory);
  } finally {
    restore();
  }
});

async function assertBlockedAsksForRows(loads: LoadCount, directory: string): Promise<void> {
  const out = await runMain(["blocked", "460", "why", "--session=worker-9"]);
  assert.ok(loads() >= 1, "the row was read through the code host, so its rows were asked for");
  assert.equal(out.code === 0, false, "and a host with no rows is not a declaration");
  assert.equal(readDeclarations(`${directory}/${WORKER_STATE_DIR}`)?.byClaimant.size ?? 0, 0, "nothing is on disk");
}
