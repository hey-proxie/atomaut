// @ts-check
import type { LoopMinute } from "../../instance-health/loop-minutes.ts";
import type { SidebarPage } from "./index.types.ts";

/** How a fixture's hour differs from a fast one with a run live: `minute` changes the line that ended `ago` minutes before the newest, or drops it (null). */
export type HourShape = Readonly<{ minute?: (ago: number, line: LoopMinute) => LoopMinute | null; opened?: readonly SidebarPage[]; end?: number }>;
