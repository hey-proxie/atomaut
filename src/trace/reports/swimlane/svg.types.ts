import type { layoutOf } from "./layout.ts";
import type { Arrow } from "./row-model.types.ts";

/** What the picture is drawn from: the layout, the start of its axis, the arrows and the dearest turn's cost. */
export type SvgInput = { layout: ReturnType<typeof layoutOf>; axis: { start: number; }; arrows: Arrow[]; dearest: number; };
