// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions, and files in a temporary directory; nothing here reaches `gh`, `herdr` or `git`
/** HEY-22: what a page reports of an update it showed is views and times and nothing else, a report sent twice is kept once, and the file keeps the last five updates. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { EMPTY_REPORTS, pageReportOf, pageReportsFileOf, PAGE_NAMES, withReport } from "./page-reports.ts";
import type { PageReport, PageReportsFile } from "./page-reports.types.ts";
import { pageReportsPath, readPageReports, savePageReport } from "./page-reports-file.ts";
import type { UpdatesFile } from "./page-reports.types.ts";

const report = (over: Partial<PageReport> = {}): PageReport => ({
  id: "r1", connection: "local", page: "Tickets", from: "v0.323.0", to: "v0.324.0", views: ["updating", "back"], updatingAt: 1_000, slowAt: null, backAt: 2_000, ...over,
});

/** A report of the update `n` (v0.<n> to v0.<n+1>), shown back at `n` seconds, with the fields of `over` in place of its own. */
const update = (n: number, over: Partial<PageReport> = {}): PageReport => report({ id: `u${n}-${over.page ?? "Tickets"}`, from: `v0.${n}.0`, to: `v0.${n + 1}.0`, updatingAt: n * 1_000, backAt: n * 1_000 + 500, ...over });

test("HEY-22: a report of Updating then Back is read as it is, with its page, versions and times", () => {
  assert.deepEqual(pageReportOf(report()), report());
});

test("HEY-22: a report of Updating, Slow and Back says the page showed Slow", () => {
  const slow = report({ views: ["updating", "slow", "back"], slowAt: 1_500 });
  assert.deepEqual(pageReportOf(slow), slow);
});

test("HEY-22: a Back whose Updating the page did not see is a report of its own, with no from and no time for Updating", () => {
  const backOnly = report({ views: ["back"], from: null, updatingAt: null });
  assert.deepEqual(pageReportOf(backOnly), backOnly);
});

test("HEY-22: a report holds the page's name, the views, the versions and the times, so a key outside that shape is refused, never dropped", () => {
  for (const extra of ["ticket", "queue", "key", "title", "token"]) {
    const refused = pageReportOf({ ...report(), [extra]: "HEY-22: the text of a ticket" });
    assert.match(String(refused), new RegExp(String.raw`no other key \(it has "${extra}"\)`), extra);
  }
  for (const missing of Object.keys(report())) {
    const rest = Object.fromEntries(Object.entries(report()).filter(([key]) => key !== missing));
    assert.equal(typeof pageReportOf(rest), "string", `without ${missing}`);
  }
});

  const isRefused = (over: Record<string, unknown>) => typeof pageReportOf({ ...report(), ...over }) === "string";

const byName = (first: string, second: string): number => {
  if (first === second) return 0;
  return first < second ? -1 : 1;
};

test("HEY-22: a page name outside the board's pages, a view that is not Updating, Slow or Back, and a version that is not one are each refused", () => {
  assert.equal(isRefused({ page: "HEY-22: the grill of the ticket" }), true);
  assert.equal(isRefused({ page: "Atomaut: Tickets" }), true, "the title with its prefix is not the page's name");
  assert.equal(isRefused({ views: ["updating", "paused", "back"] }), true);
  assert.equal(isRefused({ to: "v0.324" }), true);
  assert.equal(isRefused({ to: `v0.324.0-${"x".repeat(40)}` }), true, "a version of more than 40 characters");
  assert.equal(isRefused({ from: "see the key file" }), true);
  assert.equal(isRefused({ connection: "../etc" }), true);
  assert.equal(isRefused({ id: "x".repeat(65) }), true);
  assert.equal(isRefused({ to: "v0.324.0-rc.1" }), false, "a pre-release is a version");
  assert.equal(isRefused({ to: "0.324.0+build5" }), false, "a build is a version, with or without its v");
  assert.equal(isRefused({}), false);
});

test("HEY-22: the views are Back, Updating then Back, or Updating, Slow then Back, with a time for each one shown, in order", () => {
  assert.equal(isRefused({ views: ["updating"] }), true, "a page that never reached Back leaves no record");
  assert.equal(isRefused({ views: [] }), true);
  assert.equal(isRefused({ views: [["updating", "back"]] }), true, "a list inside the list is not the views");
  assert.equal(isRefused({ views: [["back"]], from: null, updatingAt: null }), true);
  assert.equal(isRefused({ views: ["back", "updating"] }), true);
  assert.equal(isRefused({ views: ["slow", "back"], from: "v0.323.0", slowAt: 1_500 }), true, "Slow follows Updating");
  assert.equal(isRefused({ views: ["updating", "slow", "back"] }), true, "Slow with no time for it");
  assert.equal(isRefused({ slowAt: 1_500 }), true, "a time for a view that was not shown");
  assert.equal(isRefused({ views: ["back"], updatingAt: null }), true, "Back alone has no from");
  assert.equal(isRefused({ views: ["back"], from: null }), true, "Back alone has no time for Updating");
  assert.equal(isRefused({ from: null }), true, "a page that showed Updating knows where it moved from");
  assert.equal(isRefused({ updatingAt: 3_000 }), true, "Back before Updating");
  assert.equal(isRefused({ views: ["updating", "slow", "back"], slowAt: 2_500 }), true, "Slow after Back");
  assert.equal(isRefused({ backAt: null }), true);
  assert.equal(isRefused({ updatingAt: 1.5 }), true, "a time is whole milliseconds");
  assert.equal(isRefused({ updatingAt: "1000" }), true);
  assert.equal(isRefused({ updatingAt: -1 }), true);
});

test("HEY-22: every page the board has is a name the report takes, and `Atomaut: ` is not part of one", () => {
  for (const page of PAGE_NAMES) assert.equal(typeof pageReportOf({ ...report(), page }), "object", page);
  assert.equal(PAGE_NAMES.some((name) => name.startsWith("Atomaut")), false);
});

test("HEY-22: a report joins the update with its versions, and a second page of the same update is listed with the first", () => {
  const file = withReport(withReport(EMPTY_REPORTS, report()), report({ id: "r2", page: "Runs", backAt: 2_100 }));
  assert.equal(file.updates.length, 1);
  assert.deepEqual(file.updates[0], { from: "v0.323.0", to: "v0.324.0", pages: [report(), report({ id: "r2", page: "Runs", backAt: 2_100 })] });
});

test("HEY-22: a Back that did not see Updating joins the update to its version, and one that comes first is given the from of a later page", () => {
  const backOnly = report({ id: "b", views: ["back"], from: null, updatingAt: null, backAt: 2_050 });
  const first = withReport(withReport(EMPTY_REPORTS, report()), backOnly);
  assert.deepEqual(first.updates.map(({ from, to, pages }) => [from, to, pages.length]), [["v0.323.0", "v0.324.0", 2]]);
  const second = withReport(withReport(EMPTY_REPORTS, backOnly), report());
  assert.deepEqual(second.updates.map(({ from, to, pages }) => [from, to, pages.length]), [["v0.323.0", "v0.324.0", 2]]);
  assert.deepEqual(withReport(EMPTY_REPORTS, backOnly).updates.map(({ from, to }) => [from, to]), [[null, "v0.324.0"]]);
});

test("HEY-22: the same id sent twice is kept once, and the file that comes back is the one that went in", () => {
  const once = withReport(EMPTY_REPORTS, report());
  assert.equal(withReport(once, report()), once);
  assert.equal(withReport(once, report({ backAt: 9_000 })), once, "the id is what names the report");
  assert.equal(once.updates[0].pages.length, 1);
});

test("HEY-22: six updates that each had a page report leave the last five, the oldest gone", () => {
  let file: PageReportsFile = EMPTY_REPORTS;
  for (const n of [1, 2, 3, 4, 5, 6]) file = withReport(file, update(n));
  assert.deepEqual(file.updates.map(({ to }) => to), ["v0.3.0", "v0.4.0", "v0.5.0", "v0.6.0", "v0.7.0"]);
});

test("HEY-22: the updates are ordered by their newest Back, so a late page of an older update does not make it the last", () => {
  let file: PageReportsFile = EMPTY_REPORTS;
  for (const entry of [update(1), update(2), update(1, { page: "Runs", backAt: 9_000 })]) file = withReport(file, entry);
  assert.deepEqual(file.updates.map(({ to }) => to), ["v0.3.0", "v0.2.0"]);
});

test("HEY-22: eleven pages of one update leave the newest ten", () => {
  const pages = Array.from({ length: 11 }, (_, n) => report({ id: `p${n}`, backAt: 2_000 + n }));
  let file: PageReportsFile = EMPTY_REPORTS;
  for (const page of pages) file = withReport(file, page);
  assert.equal(file.updates.length, 1);
  assert.deepEqual(file.updates[0].pages.map(({ id }) => id), pages.slice(1).map(({ id }) => id));
});

test("HEY-22: a file is read back only when every report in it is one", () => {
  const file = withReport(EMPTY_REPORTS, report());
  // eslint-disable-next-line unicorn/prefer-structured-clone -- structuredClone would keep undefined fields that JSON drops
  const stored = JSON.parse(JSON.stringify(file));
  assert.deepEqual(pageReportsFileOf(stored), file);
  const withExtraKey = { updates: [{ from: "v0.1.0", to: "v0.2.0", pages: [{ ...report(), ticket: "x" }] }] };
  assert.match(String(pageReportsFileOf(withExtraKey)), /^update 1: .*no other key/);
  assert.match(String(pageReportsFileOf({ updates: "none" })), /updates/);
  assert.match(String(pageReportsFileOf([])), /updates/);
});

test("HEY-22: the file's own keys are exactly the shape: an update holds from, to and pages, and a page the nine keys of a report", () => {
  const directory = temporaryDirectory("page-reports-");
  const path = pageReportsPath(directory);
  savePageReport(path, report({ views: ["updating", "slow", "back"], slowAt: 1_500 }));
  const stored = JSON.parse(readFileSync(path, "utf8")) as UpdatesFile;
  assert.deepEqual(Object.keys(stored), ["updates"]);
  assert.deepEqual(Object.keys(stored.updates[0]).toSorted(byName), ["from", "pages", "to"]);
  assert.deepEqual(Object.keys(stored.updates[0].pages[0]).toSorted(byName), ["backAt", "connection", "from", "id", "page", "slowAt", "to", "updatingAt", "views"]);
});

test("HEY-22: the reports are kept at <state>/tickets/page-reports.json, and a file that is not there holds none", () => {
  const directory = temporaryDirectory("page-reports-");
  assert.equal(pageReportsPath(directory), join(directory, "tickets", "page-reports.json"));
  assert.deepEqual(readPageReports(pageReportsPath(directory)), EMPTY_REPORTS);
  savePageReport(pageReportsPath(directory), report());
  assert.deepEqual(readPageReports(pageReportsPath(directory)).updates[0].pages, [report()]);
  assert.deepEqual(readdirSync(join(directory, "tickets")), ["page-reports.json"], "the temporary file is renamed away");
});

test("HEY-22: a report already in the file is not written again, and a file that cannot be read is said to be that and is replaced by the next report", () => {
  const directory = temporaryDirectory("page-reports-");
  const path = pageReportsPath(directory);
  savePageReport(path, report());
  const before = readFileSync(path, "utf8");
  savePageReport(path, report());
  assert.equal(readFileSync(path, "utf8"), before);
  writeFileSync(path, "{not json");
  assert.throws(() => readPageReports(path), /cannot be read as JSON/);
  writeFileSync(path, JSON.stringify({ updates: [{ from: "v0.1.0", to: "v0.2.0", pages: [{ page: "x" }] }] }));
  assert.throws(() => readPageReports(path), /does not hold page reports/);
  savePageReport(path, report({ id: "r9" }));
  assert.deepEqual(readPageReports(path).updates[0].pages.map(({ id }) => id), ["r9"]);
  assert.equal(existsSync(`${path}.${process.pid}.tmp`), false);
});
