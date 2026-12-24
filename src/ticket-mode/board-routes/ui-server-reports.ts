// @ts-check
/**
 * The routes of `ticket:ui` a page of the board reports to (`ui-server.ts`): what it showed through an update (HEY-22), and how long it took to draw (HEY-30).
 *
 * ONLY A PAIRED PAGE REPORTS. The service calls a route's `keep` for a paired browser alone; a script holding the key has no page and gets the route's `keyRefusal`, and a request with neither never reaches a route. Each
 * body is checked by its report's own rules (`page-reports.ts`, `page-draws.ts`), which refuse whatever is not a report, and no report goes to an instance.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { readJson, sendJson } from "./local-http.ts";
import { pageDrawOf } from "../page-reports/page-draws.ts";
import { pageDrawsFile } from "../page-reports/page-draws-file.ts";
import { pageReportOf } from "../page-reports/page-reports.ts";
import { savePageReport } from "../page-reports/page-reports-file.ts";

/** The most a page may send in one report: a few names, versions, times and a flag. */
const REPORT_BODY_BYTES = 2048;

/** One route a page reports to: the sentence a key holder is refused with (`keyRefusal`), and what checks and keeps a paired page's report. */
export type ReportRoute = Readonly<{ keyRefusal: string; keep: (request: IncomingMessage, response: ServerResponse) => Promise<void> }>;

/** The files the reports are kept in. A report with no file here has no route. */
export type ReportFiles = Readonly<{ pageReports?: string; pageDraws?: string }>;

/** The routes a page reports to, by path: the update reports kept in the file `pageReports` names, and the draw times in the one `pageDraws` names. */
export function reportRoutes({ pageReports, pageDraws }: ReportFiles): ReadonlyMap<string, ReportRoute> {
  const routes = new Map<string, ReportRoute>();
  if (pageReports !== undefined) routes.set("/api/page-reports", { keyRefusal: "only a paired page reports what it showed", keep: (request, response) => keepPageReport(request, response, pageReports) });
  if (pageDraws !== undefined) routes.set("/api/page-draws", drawRoute(pageDraws));
  return routes;
}

/** The route of the draw times kept in the file at `path`, which has one writer, so that two reports never interleave. */
function drawRoute(path: string): ReportRoute {
  const draws = pageDrawsFile(path);
  return { keyRefusal: "only a paired page reports how it drew", keep: (request, response) => keepPageDraw(request, response, draws) };
}

/** A paired page's report of the update it showed (HEY-22), in the body of `request`, kept in the reports file at `path`. `response` says whether it was kept. */
async function keepPageReport(request: IncomingMessage, response: ServerResponse, path: string): Promise<void> {
  const report = await reportOf(request, pageReportOf);
  if (typeof report === "string") return sendJson(response, 400, { value: { error: report } });
  savePageReport(path, report);
  sendJson(response, 200, { value: { stored: true } });
}

/** A paired page's report of how long it took to draw (HEY-30), in the body of `request`, added to the `draws` file with the time it arrived. `response` says whether it was kept: a file that cannot be written is a 500. */
async function keepPageDraw(request: IncomingMessage, response: ServerResponse, draws: ReturnType<typeof pageDrawsFile>): Promise<void> {
  const draw = await reportOf(request, pageDrawOf);
  if (typeof draw === "string") return sendJson(response, 400, { value: { error: draw } });
  if (!(await draws.save(draw))) return sendJson(response, 500, { value: { error: "the report could not be kept" } });
  sendJson(response, 200, { value: { stored: true } });
}

/** The report in the body of `request` as `check` reads it, or why it is not one: a body that is too long, not JSON, or not what `check` takes. */
async function reportOf<T>(request: IncomingMessage, check: (json: unknown) => T | string): Promise<T | string> {
  try {
    return check(await readJson(request, REPORT_BODY_BYTES));
  } catch (err) {
    return String((err as Error)?.message ?? err);
  }
}
