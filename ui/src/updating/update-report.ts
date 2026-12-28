/**
 * What the page left open writes down of the update it shows: the one record it sends at Back (PURE, no React).
 *
 * A VERIFIER RUN CANNOT HOLD A PAGE OPEN, so this page is the witness of "Updating, then Back" (HEY-22). It follows the `UpdateView`s the shell already computes (`update-model.ts`) and makes one `PageReport`
 * (`src/ticket-mode/page-reports/page-reports.ts`, the shape `ticket:ui` accepts) when it shows Back. While Updating the board is down, so nothing is sent then; a page closed while Updating, or whose outage ended on the same
 * version, sends nothing, and so no half record exists. A Back the page did not see begin (the instance moved, but its last good read did not say an update was under way) is recorded as Back alone: the honest
 * record, which says Updating was not shown.
 */
import type { PageName } from "../../../src/ticket-mode/page-reports/page-reports.ts";
import type { PageReport } from "../../../src/ticket-mode/page-reports/page-reports.types.ts";
import { TITLES } from "../shell/routes.ts";
import type { Page } from "../shell/routes.types.ts";
import type { UpdateView,UpdatingView } from "./update-model.types.ts";
import type { Sighting, Watch, Watched } from "./update-report.types.ts";

export const IDLE_WATCH: Watch = { kind: "idle" };

const VIEWS_WITHOUT_SLOW: PageReport["views"] = ["updating", "back"];
const VIEWS_WITH_SLOW: PageReport["views"] = ["updating", "slow", "back"];

/** The name of `page` as a person reads it, which is its title without the board's name in front of it. */
export const pageNameOf = (page: Page): PageName => TITLES[page].replace(/^Atomaut: /, "") as PageName;

/**
 * What the page watches after `view` was seen as `sighting` says, and the report that `view` completes, given what the page watched before it (`watch`). The first Updating starts a witness; Slow, once, stamps the time
 * it was first shown; Back completes the report, whose move is from the version the instance ran to the version the page read after it. Back with no Updating watched is a report of Back alone, and a Back already
 * reported is not reported again. A `none` view ends what the page watched: the outage ended on the version it began on. PURE.
 */
export function reportAfter(watch: Watch, view: UpdateView, sighting: Sighting): Watched {
  switch (view.kind) {
    case "none": {
      return { watch: IDLE_WATCH, report: null };
    }
    case "updating": {
      return { watch: watching(watch, view, sighting), report: null };
    }
    case "back": {
      return watch.kind === "reported" ? { watch, report: null } : { watch: { kind: "reported" }, report: completed(watch, view.to, sighting) };
    }
  }
}

/** The Updating the page watches once it has seen `view` as `sighting` says: the one it already watched (`watch`), with its Slow time once `view` is Slow, or a new one. PURE. */
function watching(watch: Watch, view: UpdatingView, sighting: Sighting): Watch {
  const { newId, at } = sighting;
  if (watch.kind !== "updating") return { kind: "updating", id: newId(), from: view.from, to: view.to, updatingAt: at, slowAt: view.slow ? at : null };
  return view.slow && watch.slowAt === null ? { ...watch, slowAt: Math.max(at, watch.updatingAt) } : watch;
}

/**
 * The report of a Back to the version `to`, as `sighting` says: what `watch` saw before it, or Back alone when it saw no Updating. Its times never run backwards, so a clock set back through the outage does not
 * make a record the service refuses. PURE.
 */
function completed(watch: Watch, to: string, sighting: Sighting): PageReport {
  const { page, connection, newId, at } = sighting;
  if (watch.kind !== "updating") return { id: newId(), connection, page: pageNameOf(page), to, backAt: at, from: null, views: ["back"], updatingAt: null, slowAt: null };
  const common = { connection, page: pageNameOf(page), to, backAt: Math.max(at, watch.slowAt ?? 0, watch.updatingAt) };
  return { id: watch.id, ...common, from: watch.from, views: watch.slowAt === null ? VIEWS_WITHOUT_SLOW : VIEWS_WITH_SLOW, updatingAt: watch.updatingAt, slowAt: watch.slowAt };
}
