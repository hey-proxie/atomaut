import { useEffect } from "react";

import type { Client } from "../api/client.ts";
import { wasMissedAtStart } from "../api/session-cache.ts";
import { pageNameOf } from "../updating/update-report.ts";
import { drawReportOf, isDrawOver } from "./draw-report.ts";
import type { DrawWatch } from "./draw-report.types.ts";
import type { Page } from "./routes.types.ts";
import type { DrawnCallback, DrawnPage, StopLooking } from "./use-draw-report.types.ts";

/**
 * Sends, once for each page load, how long the page took to draw (HEY-30; see `draw-report.ts`): from the navigation's start to the first frame after hydration with nothing visibly loading, or at the longest
 * time a report states. The `client` sends it to `ticket:ui`. Nothing on screen changes, and a report that is not taken is dropped. `page` is the page drawn. A page
 * with no watch, one not served by `Shell.astro` as a component test draws it, sends nothing.
 */
export function useDrawReport(page: Page, client: Pick<Client, "reportDraw">): void {
  useEffect(() => {
    const watch = globalThis.__atomautDraw;
    return watch === undefined || watch.sent ? undefined : onDrawn(watch, (ms) => deliver(client, watch, { page, ms }));
  }, [page, client]);
}

/** Calls `drawn` with the time of the first frame at which the draw `watch` watches is over. Returns what stops looking. */
function onDrawn(watch: DrawWatch, drawn: DrawnCallback): StopLooking {
  let frame = 0;
  const look = () => {
    const now = performance.now();
    if (isDrawOver(watch, now)) return drawn(now);
    frame = requestAnimationFrame(look);
  };
  frame = requestAnimationFrame(look);
  return () => cancelAnimationFrame(frame);
}

/** Settle the load's one report of `watch`, and send it with the `client` when there is one: the `drawn` page and the time its draw took. */
function deliver(client: Pick<Client, "reportDraw">, watch: DrawWatch, drawn: DrawnPage): void {
  watch.stop();
  const report = drawReportOf({ kind: watch.kind, skeleton: watch.skeleton, hidden: watch.hidden, missed: wasMissedAtStart() }, pageNameOf(drawn.page), drawn.ms);
  if (report !== null) void client.reportDraw(report);
}
