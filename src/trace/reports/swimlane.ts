import { waterfall } from "../waterfall/waterfall.ts";
import type { SwimlaneInput } from "./swimlane.types.ts";
import { axisOf, layoutOf } from "./swimlane/layout.ts";
import { pageOf } from "./swimlane/page.ts";
import { collect } from "./swimlane/row-model.ts";

/**
 * The swimlane of one row, as one self-contained HTML page.
 * It runs `waterfall` itself, so its repeats and review waits are the waterfall's own reading of the events, not a second one.
 * @param input the page's material: the row's events, the reading's time and the page's title
 * @param input.events `events` as `eventsForRow` returns them
 * @param input.now `now` is the reading's time, which an open run extends to
 * @param input.title the page's title
 */
export function swimlane({ events, now, title }: SwimlaneInput): string {
  const wf = waterfall({ events, now });
  const model = collect(events, wf, now);
  const axis = axisOf(wf, model, now);
  const dearest = Math.max(0, ...model.bars.map((bar) => (typeof bar.costUsd === "number" ? bar.costUsd : 0)));
  return pageOf({ title, now, wf, model, axis, dearest, layout: layoutOf(model, axis) });
}
