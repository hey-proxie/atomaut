// @ts-check
/**
 * How long a page of the board took to draw, as the page itself reports it (HEY-30): the report's shape, its checks, and the lines of the file that keeps them. PURE, with no `node:` import, so the page imports
 * it as it imports `page-reports.ts`.
 *
 * THE PAGE IS THE ONLY WITNESS. A run may not pair a browser or read the board's key, so it cannot time a page of the real board. Each page sends one `PageDraw` once it has drawn (`POST /api/page-draws`), and
 * `agent-org doctor` reads the file `ticket:ui` keeps them in (`install/doctor-draws.ts`).
 *
 * A REPORT HOLDS VIEWS, NOT DATA. `pageDrawOf` refuses any key outside the shape, so a page name, the kind of view, a time and a flag are all it can carry.
 */
import { PAGE_NAMES, type PageName } from "./page-reports.ts";

/** A page the tab drew with nothing kept of the board (`first-load`), or one drawn after another in the same tab (`navigation`). */
export type DrawKind = "first-load" | "navigation";

/** The longest draw a report states: a page still loading this long after its navigation began reports this. */
export const DRAW_CAP_MS = 30_000;

/** What one page reports of one load: the time from its navigation's start to the first frame with nothing loading, and whether any frame before it showed a skeleton. */
export type PageDraw = Readonly<{ page: PageName; kind: DrawKind; ms: number; skeleton: boolean }>;

/** A report as the file keeps it: with `at`, when `ticket:ui` received it, in milliseconds since the epoch. */
export type StoredDraw = PageDraw & Readonly<{ at: number }>;

const DRAW_KEYS: readonly string[] = ["page", "kind", "ms", "skeleton"];
const KINDS: readonly unknown[] = ["first-load", "navigation"] satisfies readonly DrawKind[];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The draws `text` holds, one JSON line each, in the file's order. A line that does not parse, or is not a stored draw, is skipped. PURE. */
export function parseDraws(text: string): StoredDraw[] {
  return text.split("\n").flatMap(storedIn);
}

/** The stored draw on `line`, as a list of one, or of none. PURE. */
function storedIn(line: string): StoredDraw[] {
  try {
    const json: unknown = JSON.parse(line);
    return isStored(json) ? [json] : [];
  } catch {
    return [];
  }
}

/** Whether `json` is a draw report with the time it was received. PURE. */
function isStored(json: unknown): json is StoredDraw {
  if (!isRecord(json)) return false;
  const { at, ...draw } = json;
  return isWholeUpTo(at, Number.MAX_SAFE_INTEGER) && typeof pageDrawOf(draw) !== "string";
}

/** `json` as a draw report, or why it is not one: every key of the shape, each of its type, and none besides. PURE. */
export function pageDrawOf(json: unknown): PageDraw | string {
  if (!isRecord(json)) return "a draw report is an object";
  const extra = Object.keys(json).filter((key) => !DRAW_KEYS.includes(key));
  if (extra.length > 0) return `a draw report holds ${DRAW_KEYS.join(", ")} and no other key (it has ${extra.map((key) => JSON.stringify(key)).join(", ")})`;
  return valueRefusal(json) ?? (json as unknown as PageDraw);
}

/** Why a value of `json` is not a draw report's, or null. PURE. */
function valueRefusal(json: Readonly<Record<string, unknown>>): string | null {
  const { page, kind, ms, skeleton } = json;
  if (!PAGE_NAMES.some((name) => name === page)) return `page is one of ${PAGE_NAMES.join(", ")}`;
  if (!KINDS.includes(kind)) return "kind is first-load or navigation";
  if (!isWholeUpTo(ms, DRAW_CAP_MS)) return `ms is a whole number from 0 to ${DRAW_CAP_MS}`;
  return typeof skeleton === "boolean" ? null : "skeleton is true or false";
}

/** Whether `value` is a whole number from 0 to `most`. PURE. */
function isWholeUpTo(value: unknown, most: number): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= most;
}
