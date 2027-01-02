/**
 * HEY-160: `GET /api/filings` lists held filings in groups, and the release, dismiss and merge routes write the person's marks and file nothing
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { setSignals } from "../board-signals/store.ts";
import { saveUpkeep, trackerUpkeepPath } from "../tracker-upkeep/state.ts";
import { saveHeld } from "./held/held.ts";
import type { HeldEntry } from "./held/held.types.ts";
import { REAL_HELD } from "./held/held-titles.test.support.ts";
import { loadMarks, NO_MARKS, saveMarks, withDismissed } from "./held/marks.ts";
import { filingsRoute, filingsWithTriageRoute } from "./route.ts";
import type { ErrorBody, FilingActionView, FilingsView } from "./route.types.ts";

const NOW = Date.UTC(2026, 11, 17, 9);

/** Two held filings, the less serious one the older. */
const TWO: readonly HeldEntry[] = [
  { id: "found:HEY-1:" + "a".repeat(64), title: "tidy queue helpers", runKey: "HEY-1", why: "tracker-full", escalation: null, since: NOW - 2000, severity: "follow-up" },
  { id: "found:HEY-2:" + "b".repeat(64), title: "a timer never fires", runKey: "HEY-2", why: "tracker-full", escalation: null, since: NOW - 1000, severity: "defect" },
];

/** A board of {@link TWO} whose tracker holds `active` of `limit`, and the sentence of releasing the `ids` named. */
function releasing(active: number, limit: number | null): string[] {
  const board = heldBoard(TWO);
  saveUpkeep(board.stateDir, { countedAt: NOW, active, limit, archivedAt: null });
  return (board.call("POST", "/api/filings/release", { ids: TWO.map(({ id }) => id) })[1] as FilingActionView).sentence.split("\n");
}

/** A board that keeps `entries` as held, with a `filing-held` signal for each of those `signalled`: the ones its last pass still held. */
function heldBoard(entries: readonly HeldEntry[], signalled: readonly HeldEntry[] = entries) {
  const board = boardOf(entries);
  setSignals(board.stateDir, "board-filing", signalled.map(({ id }) => ({ kind: "filing-held", key: null, reason: "held", since: null, act: "none", target: id })));
  return board;
}

/** A board over a temporary directory that holds `entries`, and a call of its routes. */
function boardOf(entries: readonly HeldEntry[] = REAL_HELD) {
  const stateDirectory = temporaryDirectory("filings-route-");
  saveHeld(stateDirectory, entries);
  const call = (method: string, path: string, body: unknown = {}): [number, unknown] => {
    const [pathname, query = ""] = path.split("?", 2);
    return filingsRoute({ stateDir: stateDirectory, now: () => NOW }, { method, path: pathname, body, query: new URLSearchParams(query) }) as [number, unknown];
  };
  return { stateDir: stateDirectory, call, list: (state = "held") => call("GET", `/api/filings?state=${state}`)[1] as FilingsView, marks: () => loadMarks(stateDirectory) };
}

const escalationOfHey77 = (): HeldEntry => REAL_HELD.find((entry) => entry.runKey === "HEY-77" && entry.why === "escalation") as HeldEntry;
const pnpmGroup = (view: FilingsView) => present(view.groups.find(({ members }) => members.length > 1), "the group of several members in the view");

test("HEY-160: GET /api/filings lists the 51 held filings as 48 groups, the four pnpm 12 findings as one, and held is the default", () => {
  const board = boardOf();
  const [status, view] = board.call("GET", "/api/filings");
  assert.equal(status, 200);
  assert.equal((view as FilingsView).state, "held");
  assert.equal((view as FilingsView).groups.length, 48);
  assert.deepEqual(pnpmGroup(board.list()).members.map(({ runKey }) => runKey).toSorted((left, right) => compareCodeUnits(String(left), String(right))), ["HEY-110", "HEY-128", "HEY-130", "HEY-28"]);
  assert.ok(board.list().groups.every(({ state }) => state === "held"));
});

test("HEY-675: only GET /api/filings asked with triage is answered with it, in the state asked, and a state there is not is refused", async () => {
  const board = { stateDir: boardOf().stateDir, now: () => NOW };
  const asked = (method: string, path: string, query: string) => filingsWithTriageRoute(board, { method, path, query: new URLSearchParams(query) });
  assert.deepEqual([asked("GET", "/api/board-signals", "triage=1"), asked("POST", "/api/filings", "triage=1"), asked("GET", "/api/filings", "state=held"), asked("GET", "/api/filings", "triage=0")], [undefined, undefined, undefined, undefined]);
  const [, view] = await asked("GET", "/api/filings", "state=dismissed&triage=1") as [number, FilingsView];
  assert.deepEqual([view.state, view.triage], ["dismissed", { state: "off" }]);
  const [status, body] = await asked("GET", "/api/filings", "state=bogus&triage=1") as [number, object];
  assert.deepEqual([status, "triage" in body], [400, false]);
});

test("HEY-160: another route, and a method that is not the route's, are not these routes' to answer", () => {
  const board = boardOf();
  assert.equal(board.call("GET", "/api/board-signals"), undefined);
  assert.equal(board.call("POST", "/api/filings"), undefined);
  assert.equal(board.call("GET", "/api/filings/release"), undefined);
});

test("HEY-160: a state that is not one of them is a 400", () => {
  assert.deepEqual(boardOf().call("GET", "/api/filings?state=filed"), [400, { error: "state must be one of held, released, dismissed, all, gathered" }]);
});

test("HEY-160: release marks the id released and the others of its group merged into it, answers the group, and files nothing", () => {
  const board = boardOf();
  const group = pnpmGroup(board.list());
  const [status, answer] = board.call("POST", "/api/filings/release", { id: group.id });
  assert.equal(status, 200);
  assert.match((answer as FilingActionView).sentence, /^released ".*" with 3 more like it: it is filed at the board's next tracker refresh, past the daily cap$/);
  const others = group.members.map(({ id }) => id).filter((id) => id !== group.id);
  assert.deepEqual(board.marks(), { released: { [group.id]: NOW }, dismissed: {}, merged: Object.fromEntries(others.map((id) => [id, group.id])) });
  assert.equal(board.list().groups.length, 47, "the group is no longer held");
  const released = board.list("released").groups;
  assert.deepEqual(released.map(({ id, state, at, members }) => ({ id, state, at, members: members.length })), [{ id: group.id, state: "released", at: NOW, members: 4 }]);
});

test("HEY-160: release takes a prefix of at least 12 characters that names one held id", () => {
  const board = boardOf();
  const { id } = escalationOfHey77();
  assert.equal(board.call("POST", "/api/filings/release", { id: id.slice(0, 20) })[0], 200);
  assert.deepEqual(Object.keys(board.marks().released), [id]);
});

testEach("a named filing that no held id answers is refused", [
  { name: "an id that is not held", body: { id: "found:HEY-1:" + "0".repeat(64) }, status: 404, error: /is not a held filing/ },
  { name: "a prefix shorter than 12 characters", body: { id: "found:HEY-7" }, status: 404, error: /is not a held filing/ },
  { name: "a prefix of more than one id", body: { id: "found:HEY-110:" }, status: 409, error: /is the start of \d+ held filings: name more of the id/ },
  { name: "no id", body: {}, status: 400, error: /id must be a held filing's id/ },
  { name: "an id that is not text", body: { id: 7 }, status: 400, error: /id must be a held filing's id/ },
], ({ body, status, error }) => {
  const board = boardOf();
  const answers = ["release", "dismiss"].map((route) => [route, board.call("POST", `/api/filings/${route}`, { ...body, reason: "a reason" })] as const);
  for (const [route, [got, answer]] of answers) {
    assert.equal(got, status, route);
    assert.match((answer as ErrorBody).error, error);
  }
  assert.deepEqual(board.marks(), NO_MARKS);
});

test("HEY-160: a filing already marked is no longer held, so naming it again is a 404", () => {
  const board = boardOf();
  const { id } = escalationOfHey77();
  board.call("POST", "/api/filings/release", { id });
  assert.equal(board.call("POST", "/api/filings/release", { id })[0], 404);
});

test("HEY-160: release of a filing sent to the board that owns a moved repository is a 409 that says to dismiss it, and marks nothing", () => {
  const moved: HeldEntry = { id: "found:HEY-138:" + "a".repeat(64), title: "a defect in a moved repository", runKey: "HEY-138", why: "moved", escalation: null, since: null };
  const board = boardOf([...REAL_HELD, moved]);
  const [status, answer] = board.call("POST", "/api/filings/release", { id: moved.id });
  assert.equal(status, 409);
  assert.match((answer as ErrorBody).error, /belongs to another board's repository and is not filed here, so dismiss it once that board has it$/);
  assert.deepEqual(board.marks(), NO_MARKS);
  assert.equal(board.call("POST", "/api/filings/dismiss", { id: moved.id, reason: "that board has it" })[0], 200, "a dismissal is allowed");
});

test("HEY-160: dismiss marks every filing of the group with the reason and the time, and lists them under dismissed", () => {
  const board = boardOf();
  const group = pnpmGroup(board.list());
  const [status, answer] = board.call("POST", "/api/filings/dismiss", { id: group.members[2].id, reason: "  pnpm 12 is fixed on the host  " });
  assert.equal(status, 200);
  assert.match((answer as FilingActionView).sentence, /^dismissed ".*" and 3 more like it: it is never filed, and is listed under dismissed$/);
  assert.deepEqual(Object.keys(board.marks().dismissed).toSorted(compareCodeUnits), group.members.map(({ id }) => id).toSorted(compareCodeUnits));
  assert.deepEqual(Object.values(board.marks().dismissed), Array.from({ length: 4 }, () => ({ at: NOW, reason: "pnpm 12 is fixed on the host" })));
  const dismissed = board.list("dismissed").groups;
  assert.deepEqual(dismissed.map(({ members, state, reason }) => ({ members: members.length, state, reason })), [{ members: 4, state: "dismissed", reason: "pnpm 12 is fixed on the host" }]);
  assert.equal(board.list("all").groups.length, 48 - 1 + 1, "all lists the 47 held and the 1 dismissed group");
});

testEach("a reason that is not one line of 1 to 500 characters is a 400", [
  { name: "none", reason: undefined }, { name: "empty", reason: "" }, { name: "blank", reason: " ".repeat(3) }, { name: "two lines", reason: "a\nb" }, { name: "501 characters", reason: "x".repeat(501) },
], ({ reason }) => {
  const board = boardOf();
  const [status, answer] = board.call("POST", "/api/filings/dismiss", { id: escalationOfHey77().id, reason });
  assert.equal(status, 400);
  assert.equal((answer as ErrorBody).error, "reason must be one line of 1 to 500 characters");
  assert.deepEqual(board.marks(), NO_MARKS);
});

test("HEY-160: merge into one of the ids marks the others merged into it", () => {
  const board = boardOf();
  const [one, two, three] = REAL_HELD.filter(({ why }) => why === "cap").slice(0, 3);
  const [status, answer] = board.call("POST", "/api/filings/merge", { ids: [one.id, two.id.slice(0, 30), three.id], into: two.id });
  assert.equal(status, 200);
  assert.match((answer as FilingActionView).sentence, /^merged 2 filings into found:.*: it is filed at the board's next tracker refresh, with a line for each of the others$/);
  assert.deepEqual(board.marks().merged, { [one.id]: two.id, [three.id]: two.id });
  assert.deepEqual(board.marks().released, {}, "the pass treats the target as released");
});

test("HEY-160: merge into a ticket's key marks every id merged into the key, and files nothing new", () => {
  const board = boardOf();
  const [one, two] = REAL_HELD.filter(({ why }) => why === "cap");
  const [status, answer] = board.call("POST", "/api/filings/merge", { ids: [one.id, two.id], into: "HEY-160" });
  assert.equal(status, 200);
  assert.match((answer as FilingActionView).sentence, /^merged 2 filings into HEY-160: each is recorded as filed there, and its run's ticket is related to it, at the board's next tracker refresh$/);
  assert.deepEqual(board.marks().merged, { [one.id]: "HEY-160", [two.id]: "HEY-160" });
});

testEach("a merge the board cannot take is refused and marks nothing", [
  { name: "one id", body: (first: string) => ({ ids: [first], into: first }), status: 400, error: /ids must name 2 to 20 held filings/ },
  { name: "the same id twice", body: (first: string) => ({ ids: [first, first], into: first }), status: 400, error: /2 to 20 different held filings/ },
  { name: "21 ids", body: (first: string) => ({ ids: Array.from({ length: 21 }, () => first), into: first }), status: 400, error: /ids must name 2 to 20 held filings/ },
  { name: "ids that are no list", body: (first: string) => ({ ids: first, into: first }), status: 400, error: /ids must name 2 to 20 held filings/ },
  { name: "an into that is not one of the ids", body: (first: string, second: string, third: string) => ({ ids: [first, second], into: third }), status: 400, error: /into must be one of ids, or a ticket's key/ },
  { name: "an id that is not held", body: (first: string) => ({ ids: [first, "found:HEY-1:" + "0".repeat(64)], into: first }), status: 404, error: /is not a held filing/ },
  { name: "no into", body: (first: string, second: string) => ({ ids: [first, second] }), status: 400, error: /id must be a held filing's id/ },
], ({ body, status, error }) => {
  const board = boardOf();
  const [first, second, third] = REAL_HELD.filter(({ why }) => why === "cap").map(({ id }) => id);
  const [got, answer] = board.call("POST", "/api/filings/merge", body(first, second, third));
  assert.equal(got, status);
  assert.match((answer as ErrorBody).error, error);
  assert.deepEqual(board.marks(), NO_MARKS);
});

test("HEY-160: merge refuses a filing sent to another board", () => {
  const moved: HeldEntry = { id: "found:HEY-138:" + "a".repeat(64), title: "a defect in a moved repository", runKey: "HEY-138", why: "moved", escalation: null, since: null };
  const board = boardOf([...REAL_HELD, moved]);
  const [status] = board.call("POST", "/api/filings/merge", { ids: [moved.id, REAL_HELD[2].id], into: REAL_HELD[2].id });
  assert.equal(status, 409);
});

test("HEY-160: a mark whose filing the pass no longer holds is still listed, by its id", () => {
  const stateDirectory = temporaryDirectory("filings-route-gone-");
  saveHeld(stateDirectory, []);
  saveMarks(stateDirectory, withDismissed(NO_MARKS, ["found:HEY-5:aa"], { at: NOW, reason: "gone" }));
  const [, view] = filingsRoute({ stateDir: stateDirectory, now: () => NOW }, { method: "GET", path: "/api/filings", query: new URLSearchParams("state=dismissed") }) as [number, FilingsView];
  assert.deepEqual(view.groups.map(({ id, title, members }) => ({ id, title, runs: members.map(({ runKey }) => runKey) })), [{ id: "found:HEY-5:aa", title: "found:HEY-5:aa", runs: ["HEY-5"] }]);
});

const CAP_IDS = REAL_HELD.filter(({ why, title }) => why === "cap" && !/pnpm/.test(title)).map(({ id }) => id);

test("HEY-265: release and dismiss take several ids: each group is marked, with a sentence and a view for each", () => {
  const board = boardOf();
  const [status, answer] = board.call("POST", "/api/filings/release", { ids: CAP_IDS.slice(0, 2) });
  assert.equal(status, 200);
  const released = answer as FilingActionView;
  assert.equal(released.sentence.split("\n").length, 2);
  assert.deepEqual(released.groups?.map(({ id }) => id), CAP_IDS.slice(0, 2));
  assert.equal(released.group.id, CAP_IDS[0], "a caller that reads one group reads the first");
  assert.deepEqual(Object.keys(board.marks().released), CAP_IDS.slice(0, 2));
  assert.equal(board.call("POST", "/api/filings/dismiss", { ids: CAP_IDS.slice(2, 5), reason: "not ours" })[0], 200);
  assert.deepEqual(board.marks().dismissed, Object.fromEntries(CAP_IDS.slice(2, 5).map((id) => [id, { at: NOW, reason: "not ours" }])));
});

test("HEY-265: two ids of one group are one release of it", () => {
  const board = boardOf();
  const { members } = pnpmGroup(board.list());
  const [, answer] = board.call("POST", "/api/filings/release", { ids: [members[1].id, members[2].id] });
  assert.equal((answer as FilingActionView).groups?.length, 1);
  assert.deepEqual(Object.keys(board.marks().released), [members[1].id]);
  assert.equal(Object.keys(board.marks().merged).length, 3);
});

testEach("several ids with one that is refused mark nothing", [
  { name: "an id that is not held", bad: `found:HEY-1:${"0".repeat(64)}`, status: 404, error: /^found:HEY-1:0+ is not a held filing/ },
  { name: "an ambiguous prefix", bad: "found:HEY-110:", status: 409, error: /^found:HEY-110: is the start of/ },
], ({ bad, status, error }) => {
  const board = boardOf();
  const answers = ["release", "dismiss"].map((route) => board.call("POST", `/api/filings/${route}`, { ids: [CAP_IDS[0], bad], reason: "a reason" }));
  assert.deepEqual(answers.map(([got]) => got), [status, status]);
  for (const [, answer] of answers) assert.match((answer as ErrorBody).error, error);
  assert.deepEqual(board.marks(), NO_MARKS);
});

testEach("ids that are no list of 1 to 50, or are given beside an id, are a 400", [
  { name: "both", body: { id: CAP_IDS[0], ids: [CAP_IDS[1]] } }, { name: "none", body: { ids: [] } }, { name: "51", body: { ids: Array.from({ length: 51 }, () => CAP_IDS[0]) } }, { name: "no list", body: { ids: CAP_IDS[0] } },
], ({ body }) => {
  const board = boardOf();
  assert.equal(board.call("POST", "/api/filings/release", body)[0], 400);
  assert.deepEqual(board.marks(), NO_MARKS);
});

const TODAY = (title: string) => `released "${title}": it is filed at the board's next tracker refresh, past the daily cap`;
const HELD = (title: string, why = "240 of 250, the last 10 kept for people") => `released "${title}": it stays held by the tracker's issue limit (${why}). It is filed before unreleased findings once there is room, past the daily cap`;

test("HEY-293: a release with no room says it stays held by the issue limit", () => {
  assert.deepEqual(releasing(240, 250), [HELD("tidy queue helpers"), HELD("a timer never fires")]);
});

test("HEY-293: with room for one of two released filings, the more serious is said to be filed and the other held", () => {
  assert.deepEqual(releasing(239, 250), [HELD("tidy queue helpers", "239 of 250, the last 10 kept for people"), TODAY("a timer never fires")]);
});

test("HEY-293: a release already waiting takes its place in the room before a later one", () => {
  const board = heldBoard(TWO);
  saveUpkeep(board.stateDir, { countedAt: NOW, active: 239, limit: 250, archivedAt: null });
  board.call("POST", "/api/filings/release", { id: TWO[1].id });
  const answer = board.call("POST", "/api/filings/release", { id: TWO[0].id })[1] as FilingActionView;
  assert.equal(answer.sentence, HELD("tidy queue helpers", "239 of 250, the last 10 kept for people"));
});

test("HEY-293: with no limit the release says what it did before", () => {
  assert.deepEqual(releasing(9000, null), [TODAY("tidy queue helpers"), TODAY("a timer never fires")]);
});

test("HEY-293: a refusal that stands is what a release and a merge say holds the filing", () => {
  const board = heldBoard(TWO);
  saveUpkeep(board.stateDir, { countedAt: NOW, active: 100, limit: 250, archivedAt: null, refused: { at: NOW, message: "usage limit exceeded" } });
  const merged = board.call("POST", "/api/filings/merge", { ids: TWO.map(({ id }) => id), into: TWO[1].id })[1] as FilingActionView;
  assert.match(merged.sentence, /: it stays held by the tracker's issue limit \(the tracker refused a new ticket\), and is filed once there is room, with a line for each of the others$/);
});

test("HEY-293: a merge into a ticket's key files nothing, so its sentence does not speak of the limit", () => {
  const board = heldBoard(TWO);
  saveUpkeep(board.stateDir, { countedAt: NOW, active: 250, limit: 250, archivedAt: null });
  const merged = board.call("POST", "/api/filings/merge", { ids: TWO.map(({ id }) => id), into: "HEY-160" })[1] as FilingActionView;
  assert.doesNotMatch(merged.sentence, /issue limit/);
});

test("HEY-293: a released filing the last pass no longer holds takes no place of the room", () => {
  const gone: HeldEntry = { id: "stalled:gone", title: "a pull request stalled long ago", runKey: null, why: "tracker-full", escalation: null, since: NOW - 9000, severity: "defect" };
  const board = heldBoard([gone, ...TWO], TWO);
  saveMarks(board.stateDir, { ...NO_MARKS, released: { [gone.id]: NOW - 8000 } });
  saveUpkeep(board.stateDir, { countedAt: NOW, active: 239, limit: 250, archivedAt: null });
  assert.equal((board.call("POST", "/api/filings/release", { id: TWO[1].id })[1] as FilingActionView).sentence, TODAY("a timer never fires"));
});

test("HEY-293: a released escalation finding and one like it take one place, since the pass files them as one ticket", () => {
  const alike: readonly HeldEntry[] = [
    { id: "found:HEY-3:" + "c".repeat(64), title: "the page sweep skips the first element", runKey: "HEY-3", why: "escalation", escalation: "access", since: NOW - 2000 },
    { id: "found:HEY-4:" + "d".repeat(64), title: "page sweep skips the first element of a page", runKey: "HEY-4", why: "tracker-full", escalation: null, since: NOW - 1000 },
  ];
  const board = heldBoard(alike);
  saveUpkeep(board.stateDir, { countedAt: NOW, active: 239, limit: 250, archivedAt: null });
  const answer = board.call("POST", "/api/filings/release", { ids: alike.map(({ id }) => id) })[1] as FilingActionView;
  assert.doesNotMatch(answer.sentence, /issue limit/);
});

test("HEY-293: a release with an unreadable upkeep record is refused whole, and marks nothing", () => {
  const board = heldBoard(TWO);
  writeFileSync(trackerUpkeepPath(board.stateDir), "{}");
  assert.throws(() => board.call("POST", "/api/filings/release", { id: TWO[0].id }), /is not a record/);
  assert.deepEqual(board.marks(), NO_MARKS);
});

/** A released follow-up, an unreleased silent failure like it that is held for `why`, and a defect of its own to release. */
const oneAlike = (why: HeldEntry["why"]): readonly HeldEntry[] => [
  { id: "found:HEY-3:" + "c".repeat(64), title: "the page sweep skips the first element", runKey: "HEY-3", why: "cap", escalation: null, since: NOW - 3000, severity: "follow-up" },
  { id: "found:HEY-5:" + "e".repeat(64), title: "a timer never fires", runKey: "HEY-5", why: "cap", escalation: null, since: NOW - 2000, severity: "defect" },
  { id: "found:HEY-4:" + "d".repeat(64), title: "page sweep skips the first element of a page", runKey: "HEY-4", why, escalation: null, since: NOW - 1000, severity: "silent-failure" },
];

testEach("HEY-523: a finding seen once, not released, lifts no released one like it, where one the cap holds does", [
  { name: "seen once: it takes no part, so the defect takes the room", why: "one-page" as const, sentence: TODAY("a timer never fires") },
  { name: "held by the cap: the two are one older filing, which takes the room", why: "cap" as const, sentence: HELD("a timer never fires", "239 of 250, the last 10 kept for people") },
], ({ why, sentence }) => {
  const held = oneAlike(why);
  const board = heldBoard(held);
  saveMarks(board.stateDir, { ...NO_MARKS, released: { [held[0].id]: NOW - 100 } });
  saveUpkeep(board.stateDir, { countedAt: NOW, active: 239, limit: 250, archivedAt: null });
  assert.equal((board.call("POST", "/api/filings/release", { id: held[1].id })[1] as FilingActionView).sentence, sentence);
});

const sharedEntry = (id: string, places: readonly string[]): HeldEntry => ({ id, title: `places under ${id}`, runKey: null, why: "same-reason", escalation: null, since: NOW, places });

test("HEY-720: a dismissal of shared reasons keeps the places of each id, and says when the reason is asked again", () => {
  const entries = [sharedEntry("same-reason:P-1:timing", ["a", "b"]), sharedEntry("same-reason:P-2:timing", ["c"])];
  const board = boardOf(entries);
  const [status, answer] = board.call("POST", "/api/filings/dismiss", { ids: entries.map(({ id }) => id), reason: "no" });
  assert.equal(status, 200);
  assert.deepEqual(Object.values(board.marks().dismissed).map(({ places }) => places), [["a", "b"], ["c"]]);
  assert.match((answer as FilingActionView).sentence, /: the same reason is asked again once 3 new open places give it, and is listed under dismissed/);
});

test("HEY-720: a shared reason's own id does not name a later round of it", () => {
  const board = boardOf([sharedEntry("same-reason:P-1:timing:2", ["d"])]);
  assert.equal(board.call("POST", "/api/filings/dismiss", { id: "same-reason:P-1:timing", reason: "no" })[0], 404);
  assert.equal(board.call("POST", "/api/filings/dismiss", { id: "same-reason:P-1:tim", reason: "no" })[0], 200);
});

test("HEY-720: the start of any other filing's id still names it, whatever number follows", () => {
  const board = boardOf([{ ...sharedEntry("stalled-pull:o/app:2", []), why: "cap" }]);
  assert.equal(board.call("POST", "/api/filings/dismiss", { id: "stalled-pull:o/app", reason: "no" })[0], 200);
});
