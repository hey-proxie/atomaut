/**
 * How a figure of the map is written for a reader, and escaped for the page.
 */
import { MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE, MS_PER_SECOND } from "../../trace-time.ts";
import type { LoopFigures, MoneyOptions } from "./figure-text.types.ts";

const SMALL_DOLLARS = 0.01;

/** @param ms the UTC day, as `YYYY-MM-DD` */
export const day = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DD".length);
export const esc = (text: unknown) => String(text).replaceAll('&', "&amp;").replaceAll('<', "&lt;").replaceAll('>', "&gt;").replaceAll('"', "&quot;").replaceAll('\'', "&#39;");
export const money = (value: number | null, { floor = false }: MoneyOptions = {}) => (value === null ? "n/a" : `${floor ? ">= " : ""}$${value.toFixed(value >= SMALL_DOLLARS ? 2 : 4)}`);

/** The dollars of `loop`: `n/a` when no row of it had a priced turn. */
export const loopMoney = (loop: LoopFigures) => (loop.count === 0 ? "$0.00" : (loop.priced === 0 ? "n/a" : money(loop.dollars, { floor: loop.floor })));

export function span(ms: number | null) {
  if (ms === null) return "n/a";
  if (ms < MS_PER_MINUTE) return `${Math.round(ms / MS_PER_SECOND)}s`;
  if (ms < MS_PER_HOUR) return `${Math.round(ms / MS_PER_MINUTE)}m`;
  return ms < MS_PER_DAY ? `${(ms / MS_PER_HOUR).toFixed(1)}h` : `${(ms / MS_PER_DAY).toFixed(1)}d`;
}
