import type { waterfall } from "../../waterfall/waterfall.ts";
import type { layoutOf } from "./layout.ts";
import type { AxisBounds } from "./layout.types.ts";
import type { SwimlaneModel } from "./row-model.types.ts";

/** What the page of one swimlane is written from. */
export type Page = { title: string; now: number; wf: ReturnType<typeof waterfall>; model: SwimlaneModel; axis: AxisBounds & { empty: boolean }; dearest: number; layout: ReturnType<typeof layoutOf>; };
