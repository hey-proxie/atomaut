/**
 * HEY-160: filings lists held filings, and filing_release, filing_dismiss and filing_merge act on them through the board's routes; filing_reopen opens a note triage closed (HEY-675)
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import type { ListedView, OmittingAnswer } from "../../ticket-mode/board-filing/into-ticket/into-ticket.test.types.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes } from "../board/fake-board.test.support.types.ts";
import type { SchemaWithRequired } from "../tool-arguments.types.ts";
import { filingTools } from "./filing-tools.ts";
import type { FilingsDetail } from "./filing-tools.types.ts";

const NOW = Date.UTC(2026, 11, 17, 9);
const ID = `found:HEY-28:${"a".repeat(64)}`;
const member = (runKey: string, id = `found:${runKey}:${"b".repeat(64)}`) => ({ id, runKey, title: `pnpm 12 breaks install (${runKey})` });
const group = (over: Record<string, unknown> = {}) => ({ id: ID, title: "pnpm 12 on the agents host cannot install atomaut", why: "cap", escalation: null, since: null, state: "held",
  members: [member("HEY-28", ID), member("HEY-110"), member("HEY-128"), member("HEY-130")], ...over });
const escalated = group({ id: "found:HEY-77:cc", title: "ai-server has no jq", why: "escalation", escalation: "frozen", members: [member("HEY-77", "found:HEY-77:cc")] });
const view = (state: string, groups: readonly unknown[]) => ({ at: NOW, state, groups });

async function call(name: string, commandArguments: Record<string, unknown>, routes: Routes = {}) {
  const board = fakeBoard(routes);
  const tool = present(filingTools({ board, now: () => NOW }).find((each) => each.name === name), "the filing tool of the given name");
  return { tool, ...(await tool.call(commandArguments)), calls: board.calls };
}

test("HEY-160: the five tools are offered in the order the names list them, the first read only and the others changing the board without destroying work", () => {
  const tools = filingTools({ board: fakeBoard({}) });
  assert.deepEqual(tools.map(({ name }) => name), ["filings", "filing_release", "filing_dismiss", "filing_merge", "filing_reopen"]);
  assert.deepEqual(tools.map(({ annotations }) => annotations?.readOnlyHint), [true, false, false, false, false]);
  assert.deepEqual(tools.slice(1).map(({ annotations }) => annotations?.destructiveHint), [false, false, false, false]);
  assert.deepEqual(tools.map(({ inputSchema }) => (inputSchema as SchemaWithRequired).required ?? []), [[], ["confirm"], ["reason", "confirm"], ["ids", "into"], ["id", "confirm"]]);
});

test("HEY-160: filings lists each held group with its id, why, title, who found it and the runs of the others like it", async () => {
  const { text, calls } = await call("filings", {}, { "GET /api/filings?state=held": view("held", [group(), escalated]) });
  assert.deepEqual(calls, [{ method: "GET", path: "/api/filings?state=held" }]);
  assert.deepEqual(text.split("\n"), [
    "2 held filing groups:",
    `- ${ID} [held by the daily cap] pnpm 12 on the agents host cannot install atomaut (found by HEY-28's worker; and 3 more like it: HEY-110, HEY-128, HEY-130)`,
    "- found:HEY-77:cc [a person decides: frozen area] ai-server has no jq (found by HEY-77's worker)",
  ]);
});

testEach("filings with a state asks the board for that state, and lists the person's decision on each", [
  { name: "released", group: group({ state: "released", at: NOW - 2 * 3_600_000 }), line: /^- found:HEY-28:a+ \[released 2 h 0 min ago\] pnpm 12 on the agents host/ },
  { name: "dismissed", group: group({ state: "dismissed", at: NOW - 3_600_000, reason: "pnpm 12 is fixed" }), line: /^- found:HEY-28:a+ \[dismissed 1 h 0 min ago: pnpm 12 is fixed\] pnpm 12 on the agents host/ },
], async ({ name, group: listed, line }) => {
  const { text, calls } = await call("filings", { state: name }, { [`GET /api/filings?state=${name}`]: view(name, [listed]) });
  assert.deepEqual(calls.map(({ path }) => path), [`/api/filings?state=${name}`]);
  assert.match(text.split("\n", 1)[0], new RegExp(`^1 ${name} filing group:$`));
  assert.match(text.split("\n", 2)[1], line);
});

test("HEY-160: filings with state all lists the held, the released and the dismissed, and says so when there are none", async () => {
  const all = await call("filings", { state: "all" }, { "GET /api/filings?state=all": view("all", [group(), group({ id: "found:HEY-9:dd", state: "dismissed", at: NOW, reason: "no" })]) });
  assert.equal(all.text.split("\n", 1)[0], "2 filing groups:");
  const none = await call("filings", {}, { "GET /api/filings?state=held": view("held", []) });
  assert.equal(none.text, "No held filings.");
});

test("HEY-160: filings with detail: true answers the board's record as JSON", async () => {
  const { text } = await call("filings", { detail: true }, { "GET /api/filings?state=held&text=1": view("held", [group()]) });
  assert.equal((JSON.parse(text) as FilingsDetail).groups[0].id, ID);
});

test("HEY-160: filings refuses a state that is not one of them, and asks the board nothing", async () => {
  const { text, isError, calls } = await call("filings", { state: "filed" });
  assert.deepEqual({ text, isError, calls }, { text: "state must be one of held, released, dismissed, all, gathered", isError: true, calls: [] });
});

const gatheredOne = (id: string, since: number | null) => group({ id, why: "gathered", rule: "saved page", since, members: [member("A11-1", id)], title: `page finding ${id}` });

test("HEY-609: filings counts the gathered ones and lists them under their rule's heading, the oldest first", async () => {
  const groups = [group(), gatheredOne("found:A11-1:new", NOW - 1000), gatheredOne("found:A11-1:unknown", null), gatheredOne("found:A11-1:old", NOW - 2000)];
  const { text } = await call("filings", {}, { "GET /api/filings?state=held": view("held", groups) });
  const lines = text.split("\n");
  assert.equal(lines[0], "1 held filing group, and 3 gathered:");
  assert.equal(lines[2], "Gathered for \"saved page\" (3), not filed by the board:");
  assert.deepEqual(lines.slice(3).map((line) => line.split(" ", 2)[1]), ["found:A11-1:old", "found:A11-1:new", "found:A11-1:unknown"]);
  assert.match(lines[3], /\[gathered for a rule, not filed one by one\] page finding/);
});

test("HEY-609: filings with state gathered lists those alone, and says so when there are none", async () => {
  const some = await call("filings", { state: "gathered" }, { "GET /api/filings?state=gathered": view("gathered", [gatheredOne("found:A11-1:aa", NOW)]) });
  assert.deepEqual(some.text.split("\n").slice(0, 2), ["1 gathered filing:", "Gathered for \"saved page\" (1), not filed by the board:"]);
  const none = await call("filings", { state: "gathered" }, { "GET /api/filings?state=gathered": view("gathered", []) });
  assert.equal(none.text, "No gathered filings.");
});

test("HEY-160: a confirmed release posts the id and answers the board's sentence", async () => {
  const sentence = "released \"pnpm 12\" with 3 more like it: it is filed at the board's next tracker refresh, past the daily cap";
  const { text, isError, calls } = await call("filing_release", { id: ID, confirm: true }, { "POST /api/filings/release": { sentence, group: group() } });
  assert.deepEqual({ text, isError, calls }, { text: sentence, isError: undefined, calls: [{ method: "POST", path: "/api/filings/release", body: { id: ID } }] });
});

test("HEY-327: filing_dismiss and its ids name detector items, and release and merge do not", () => {
  const tools = filingTools({ board: {} as never });
  const named = tools.filter(({ description, inputSchema }) => /detector item/.test(description + JSON.stringify(inputSchema))).map(({ name }) => name);
  assert.deepEqual(named, ["filing_dismiss"]);
});

test("HEY-160: a confirmed dismissal posts the id and the reason and answers the board's sentence", async () => {
  const { text, calls } = await call("filing_dismiss", { id: ID, reason: "pnpm 12 is fixed on the host", confirm: true }, { "POST /api/filings/dismiss": { sentence: "dismissed it", group: group() } });
  assert.equal(text, "dismissed it");
  assert.deepEqual(calls, [{ method: "POST", path: "/api/filings/dismiss", body: { id: ID, reason: "pnpm 12 is fixed on the host" } }]);
});

testEach("release and dismissal without confirm: true, or without what they need, send the board nothing", [
  { name: "release without confirm", tool: "filing_release", args: { id: ID }, text: /^refused: releasing the held filing found:HEY-28:a+ needs confirm: true/ },
  { name: "release with confirm false", tool: "filing_release", args: { id: ID, confirm: false }, text: /^refused: releasing the held filing .* needs confirm: true/ },
  { name: "release without an id", tool: "filing_release", args: { confirm: true }, text: /^id must be a non-empty string$/ },
  { name: "dismissal without confirm", tool: "filing_dismiss", args: { id: ID, reason: "no" }, text: /^refused: dismissing the held filing .* needs confirm: true/ },
  { name: "dismissal without a reason", tool: "filing_dismiss", args: { id: ID, confirm: true }, text: /^reason must be a non-empty string$/ },
], async ({ tool, args: commandArguments, text }) => {
  const answer = await call(tool, commandArguments);
  assert.equal(answer.isError, true);
  assert.match(answer.text, text);
  assert.deepEqual(answer.calls, []);
});

test("HEY-160: a merge into one of the ids posts both and answers the board's sentence, with no confirm", async () => {
  const [one, two] = [ID, `found:HEY-110:${"b".repeat(64)}`];
  const { text, calls } = await call("filing_merge", { ids: [one, two], into: one }, { "POST /api/filings/merge": { sentence: "merged 1 filing into found:HEY-28", group: group() } });
  assert.equal(text, "merged 1 filing into found:HEY-28");
  assert.deepEqual(calls, [{ method: "POST", path: "/api/filings/merge", body: { ids: [one, two], into: one } }]);
});

test("HEY-160: a merge into a ticket's key posts the key as it was named", async () => {
  const { calls } = await call("filing_merge", { ids: ["found:HEY-28:aaaaaaaa", "found:HEY-110:bbbbbbbb"], into: "HEY-160" }, { "POST /api/filings/merge": { sentence: "merged 2 filings into HEY-160", group: group() } });
  assert.deepEqual(calls[0].body, { ids: ["found:HEY-28:aaaaaaaa", "found:HEY-110:bbbbbbbb"], into: "HEY-160" });
});

testEach("a merge with ids that are no list of 2 to 20, or with no into, sends the board nothing", [
  { name: "one id", args: { ids: [ID], into: ID }, text: "ids must be a list of 2 to 20 held filings' ids" },
  { name: "21 ids", args: { ids: Array.from({ length: 21 }, () => ID), into: ID }, text: "ids must be a list of 2 to 20 held filings' ids" },
  { name: "ids that are not text", args: { ids: [ID, 7], into: ID }, text: "ids must be a list of 2 to 20 held filings' ids" },
  { name: "no into", args: { ids: [ID, "found:HEY-110:b"] }, text: "into must be a non-empty string" },
], async ({ args: commandArguments, text }) => {
  const answer = await call("filing_merge", commandArguments);
  assert.deepEqual({ text: answer.text, isError: answer.isError, calls: answer.calls }, { text, isError: true, calls: [] });
});

testEach("a refusal from the board is the tool's answer, unchanged", [
  { name: "an ambiguous prefix", tool: "filing_release", args: { id: "found:HEY-110:", confirm: true }, route: "POST /api/filings/release", status: 409, error: "found:HEY-110: is the start of 2 held filings: name more of the id" },
  { name: "a filing that is not held", tool: "filing_dismiss", args: { id: ID, reason: "no", confirm: true }, route: "POST /api/filings/dismiss", status: 404, error: `${ID} is not a held filing: filings lists the held ones` },
  { name: "a filing sent to another board", tool: "filing_release", args: { id: ID, confirm: true }, route: "POST /api/filings/release", status: 409, error: `${ID} belongs to another board's repository and is not filed here, so dismiss it once that board has it` },
  { name: "a merge into an id outside ids", tool: "filing_merge", args: { ids: [ID, "found:HEY-110:bbbbbbbb"], into: "found:HEY-9:cccccccc" }, route: "POST /api/filings/merge", status: 400, error: "into must be one of ids, or a ticket's key such as HEY-160" },
], async ({ tool, args: commandArguments, route, status, error }) => {
  const answer = await call(tool, commandArguments, { [route]: () => [status, { error }] });
  assert.deepEqual({ text: answer.text, isError: answer.isError }, { text: error, isError: true });
});

const SECOND = `found:HEY-110:${"b".repeat(64)}`;

test("HEY-265: a release and a dismissal of several ids post them as one call, and a list of one is sent as an id, which an older board takes", async () => {
  const routes = { "POST /api/filings/release": { sentence: "released both", group: group() }, "POST /api/filings/dismiss": { sentence: "dismissed both", group: group() } };
  const released = await call("filing_release", { ids: [ID, SECOND], confirm: true }, routes);
  assert.deepEqual(released.calls.map(({ body }) => body), [{ ids: [ID, SECOND] }]);
  const dismissed = await call("filing_dismiss", { ids: [ID, SECOND], reason: "no", confirm: true }, routes);
  assert.deepEqual(dismissed.calls.map(({ body }) => body), [{ ids: [ID, SECOND], reason: "no" }]);
  const single = await call("filing_release", { ids: [ID], confirm: true }, routes);
  assert.deepEqual(single.calls.map(({ body }) => body), [{ id: ID }]);
});

testEach("ids that are not 1 to 50 ids, or are given beside an id, send the board nothing", [
  { name: "both", args: { id: ID, ids: [SECOND] }, text: "name either id or ids, not both" },
  { name: "none", args: { ids: [] }, text: "ids must be a list of 1 to 50 held filings' ids" },
  { name: "51", args: { ids: Array.from({ length: 51 }, () => ID) }, text: "ids must be a list of 1 to 50 held filings' ids" },
  { name: "not text", args: { ids: [7] }, text: "ids must be a list of 1 to 50 held filings' ids" },
], async ({ args: commandArguments, text }) => {
  const answer = await call("filing_release", { ...commandArguments, confirm: true });
  assert.deepEqual({ text: answer.text, isError: answer.isError, calls: answer.calls }, { text, isError: true, calls: [] });
});

test("HEY-265: filings names a filing's severity, and says that a request waits for the ticket writer", async () => {
  const { text } = await call("filings", {}, { "GET /api/filings?state=held": view("held", [group({ severity: "defect" }), group({ id: "writer-request:HEY-9:ee", why: "writer" })]) });
  assert.match(text, /\[defect; held by the daily cap\]/);
  assert.match(text, /- writer-request:HEY-9:ee \[waiting for the ticket writer\]/);
});

test("HEY-523: the tools say that a finding seen once is a person's to decide, to list and to release", () => {
  const described = new Map(filingTools({ board: {} as never }).map(({ name, description }) => [name, description]));
  assert.match(described.get("filings") ?? "", /seen on one page or in one reading only \(a person decides\)/);
  assert.match(described.get("filing_release") ?? "", /or one seen on one page or in one reading only, is the person's yes to it: call this only on their decision/);
});

test("HEY-674: filings asks the board for the ids named", async () => {
  const { calls } = await call("filings", { ids: [ID] }, { [`GET /api/filings?state=held&id=${encodeURIComponent(ID)}`]: view("held", [group()]) });
  assert.deepEqual(calls.map(({ path }) => path), [`/api/filings?state=held&id=${encodeURIComponent(ID)}`]);
});

test("HEY-674: a detail answer over its size names the ids of the groups left out, and filings with those ids gives them whole", async () => {
  const groups = Array.from({ length: 30 }, (_, at) => group({ id: `found:HEY-${at}:x`, members: [{ ...member(`HEY-${at}`, `found:HEY-${at}:x`), text: "z".repeat(19_000) }] }));
  const { text } = await call("filings", { detail: true }, { "GET /api/filings?state=held&text=1": view("held", groups) });
  const answer = JSON.parse(text) as FilingsDetail & OmittingAnswer;
  const left = answer.omitted.groups.keys;
  assert.ok(left.length > 0, "some groups are left out");
  assert.deepEqual([...answer.groups.map(({ id }) => id), ...left], groups.map(({ id }) => id));
  assert.match(answer.omitted.groups.get, /filings with detail: true and ids/);
  assert.ok(answer.groups.every((listed) => (listed as unknown as ListedView["groups"][number]).members[0].text?.length === 19_000), "no text is cut");
});

test("HEY-675: filing_reopen asks the board to open the note, and only with confirm", async () => {
  const done = await call("filing_reopen", { id: ID, confirm: true }, { "POST /api/filings/reopen": { sentence: "it is open again" } });
  assert.deepEqual([done.text, done.calls.map(({ path }) => path)], ["it is open again", ["/api/filings/reopen"]]);
  const refused = await call("filing_reopen", { id: ID });
  assert.deepEqual([refused.isError, refused.calls], [true, []]);
});
