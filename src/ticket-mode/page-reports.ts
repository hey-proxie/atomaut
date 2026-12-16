// @ts-check
/**
 * What a page left open on the board reports of an update it showed (HEY-22): the record's shape, its checks, and the bounded file of them. PURE, with no `node:` import, so the page imports it as it imports
 * `board-view/update-banner.ts`.
 *
 * A PAGE REPORTS WHAT IT SHOWED, ONCE, AT BACK. A verifier run cannot hold a page open and may not pair a browser, so the only witness of "Updating, then Back, on a page left open" is that page. It sends one complete
 * `PageReport` when it shows Back, to `ticket:ui` (`POST /api/page-reports`), which keeps the last few in a file that `agent-org ticket:page-reports` prints. A page closed while Updating sends nothing, so no half record exists.
 *
 * THE RECORD HOLDS VIEWS, NOT DATA. `pageReportOf` refuses any key outside the shape, so a page name, the view names, two versions, the connection's name and times are all a report can carry: no ticket text, no queue data, no key.
 */

/** The screens a page shows through an update, in the order it shows them. */
export type PageReportView = "updating" | "slow" | "back";

/** The pages of the board as a person reads them: the title of each route without its `Atomaut: ` prefix (`ui/src/shell/routes.ts`, whose test holds the two together). */
export const PAGE_NAMES = ["Tickets", "Runs", "Run detail", "Outcomes", "Lessons", "Settings, Models", "Settings, Workers", "Settings, Machine", "Plugins"] as const;

export type PageName = (typeof PAGE_NAMES)[number];

/** What one page showed through one update. A time is milliseconds since the epoch, and null when that screen was not shown. */
export type PageReport = Readonly<{
  /** A random id the page made when its Updating began, so a report sent twice is kept once. */
  id: string;
  /** The name of the connection the page was showing. */
  connection: string;
  page: PageName;
  /** The version the instance ran before the update. Null only for a page that never showed Updating. */
  from: string | null;
  to: string;
  views: readonly PageReportView[];
  updatingAt: number | null;
  slowAt: number | null;
  backAt: number;
}>;

/** One update, as the pages that watched it reported it. `from` is null while only pages that never showed Updating have reported it. */
export type ReportedUpdate = Readonly<{ from: string | null; to: string; pages: readonly PageReport[] }>;

/** The file: the last updates a page reported, the newest last. */
export type PageReportsFile = Readonly<{ updates: readonly ReportedUpdate[] }>;

export const EMPTY_REPORTS: PageReportsFile = { updates: [] };

/** How many updates the file keeps, and how many pages of one update: a person with many tabs cannot grow it without bound. */
export const KEPT_UPDATES = 5;
export const KEPT_PAGES = 10;

const REPORT_KEYS = ["id", "connection", "page", "from", "to", "views", "updatingAt", "slowAt", "backAt"] as const;
const VERSION = /^v?\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/;
const VERSION_CHARS = 40;
const ID = /^[A-Za-z0-9-]{1,64}$/;
const CONNECTION = /^[A-Za-z0-9_-]{1,64}$/;
/** The view lists a page can show: Back alone (the instance moved with no Updating shown), Updating then Back, and Updating, Slow, then Back. */
const VIEW_LISTS: readonly string[] = ["back", "updating,back", "updating,slow,back"];

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
const isVersion = (value: unknown): value is string => typeof value === "string" && value.length <= VERSION_CHARS && VERSION.test(value);
const isVersionOrNull = (value: unknown): boolean => value === null || isVersion(value);
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
export const isPageName = (value: unknown): value is PageName => PAGE_NAMES.some((name) => name === value);

/**
 * The file `json` holds, or why it is not one: every page of every update is a report. PURE.
 */
export function pageReportsFileOf(json: unknown): PageReportsFile | string {
  if (!isRecord(json) || !Array.isArray(json.updates)) return "the file holds { \"updates\": [...] }";
  const reads = json.updates.map(updateOf);
  const bad = reads.findIndex((read) => typeof read === "string");
  return bad === -1 ? { updates: reads as ReportedUpdate[] } : `update ${bad + 1}: ${String(reads[bad])}`;
}

/** The update `entry` holds, or why it is not one: its versions, and the reports under them, each a valid report. PURE. */
function updateOf(entry: unknown): ReportedUpdate | string {
  if (!isRecord(entry) || !Array.isArray(entry.pages)) return "an update holds from, to and pages";
  if (!isVersion(entry.to) || !isVersionOrNull(entry.from)) return "from and to are versions";
  const reads = entry.pages.map(pageReportOf);
  const refusal = reads.find((read): read is string => typeof read === "string");
  return refusal ?? { from: entry.from as string | null, to: entry.to, pages: reads as PageReport[] };
}

/**
 * `json` as a page report, or why it is not one. Every key of the shape must be there and none besides, each of its type: the report is views and times, and anything else is refused, never dropped. The views
 * are Back, Updating and Back, or Updating, Slow and Back, each time is there exactly when its view is, and the times do not run backwards. PURE.
 */
export function pageReportOf(json: unknown): PageReport | string {
  if (!isRecord(json)) return "a page report is an object";
  return otherKeyRefusal(json, "a page report", REPORT_KEYS) ?? identityRefusal(json) ?? viewsRefusal(json) ?? (json as unknown as PageReport);
}

/** Why `json` has a key that `what`, a shape of the `keys` alone, does not, or null. PURE. */
export function otherKeyRefusal(json: Readonly<Record<string, unknown>>, what: string, keys: readonly string[]): string | null {
  const extra = Object.keys(json).filter((key) => !keys.includes(key));
  return extra.length === 0 ? null : `${what} holds ${keys.join(", ")} and no other key (it has ${extra.map((key) => JSON.stringify(key)).join(", ")})`;
}

/** Why the page, connection, id and versions of `json` are not a report's, or null. PURE. */
function identityRefusal(json: Readonly<Record<string, unknown>>): string | null {
  if (typeof json.id !== "string" || !ID.test(json.id)) return "id is 1 to 64 letters, digits and hyphens";
  if (typeof json.connection !== "string" || !CONNECTION.test(json.connection)) return "connection is a connection's name";
  if (!isPageName(json.page)) return `page is one of ${PAGE_NAMES.join(", ")}`;
  if (!isVersion(json.to)) return "to is a version such as v0.324.0";
  return isVersionOrNull(json.from) ? null : "from is a version such as v0.323.0, or null";
}

/** Why the views and times of `json` are not a report's, or null. PURE. */
function viewsRefusal(json: Readonly<Record<string, unknown>>): string | null {
  const { views, from, updatingAt, slowAt, backAt } = json;
  if (!Array.isArray(views) || !views.every((view) => typeof view === "string") || !VIEW_LISTS.includes(views.join(","))) return `views are ${VIEW_LISTS.map((list) => `[${list}]`).join(", ")}`;
  if ((views[0] === "back") !== (from === null)) return "from is null exactly when Updating was not shown";
  const expected = [views.includes("updating"), views.includes("slow")];
  if (![updatingAt, slowAt].every((time, index) => (expected[index] ? isTime(time) : time === null))) return "updatingAt and slowAt are times exactly for the views shown, and null for the others";
  return timesRefusal([updatingAt, slowAt, backAt]);
}

/** Why the times `at` (Updating, Slow, Back) are not a report's, or null: Back is a time, and the times shown do not run backwards. PURE. */
function timesRefusal(at: readonly unknown[]): string | null {
  if (!isTime(at[2])) return "backAt is a time";
  const shown = at.filter(isTime);
  return shown.every((time, index) => index === 0 || time >= shown[index - 1]) ? null : "the times do not run backwards";
}

/** Whether `report` is a page of `update`: the same move, or a Back whose start the page did not see. */
const joins = (update: ReportedUpdate, report: PageReport): boolean => update.to === report.to && (update.from === report.from || update.from === null || report.from === null);

/** The newest `backAt` of `update`, or 0 for one with no page. */
const newestBack = (update: ReportedUpdate): number => Math.max(0, ...update.pages.map((page) => page.backAt));

/** The newest {@link KEPT_PAGES} of `pages`, oldest first. A page that reported at the same time as another stays after it. */
const newestPages = (pages: readonly PageReport[]): PageReport[] => pages.toSorted((a, b) => a.backAt - b.backAt).slice(-KEPT_PAGES);

/**
 * The `file` with `report` in it. A report whose `id` the file holds changes nothing (the same object comes back), so a resend is safe. A report joins the update that has its versions (the newest such one), or
 * starts one. The file keeps the last {@link KEPT_UPDATES} updates by each one's newest `backAt`, and the newest {@link KEPT_PAGES} pages of an update. PURE.
 */
export function withReport(file: PageReportsFile, report: PageReport): PageReportsFile {
  if (file.updates.some((update) => update.pages.some((page) => page.id === report.id))) return file;
  const at = file.updates.findLastIndex((update) => joins(update, report));
  const joined = (update: ReportedUpdate): ReportedUpdate => ({ from: update.from ?? report.from, to: update.to, pages: newestPages([...update.pages, report]) });
  const updates = at === -1 ? [...file.updates, { from: report.from, to: report.to, pages: [report] }] : file.updates.map((update, index) => (index === at ? joined(update) : update));
  return { updates: updates.toSorted((a, b) => newestBack(a) - newestBack(b)).slice(-KEPT_UPDATES) };
}
