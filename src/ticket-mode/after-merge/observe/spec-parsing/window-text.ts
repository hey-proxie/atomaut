// @ts-check
/** Reads a plan's `Window:` text into a length of time, or says why it is not one. */
import { DAY_MS, HOUR_MS, MINUTE_MS, WINDOW_MAX_MS } from "../watch-model.ts";

const WINDOW = /^(\d+)\s*(m|h|d)$/;

/**
 * A window as a plan writes it ("30m", "6h", "7d"), in milliseconds, or why it is not one. PURE.
 * @param text the window as the plan writes it, when it gives one
 */
export function parseWindow(text: string | undefined): number | string {
  const given = text === undefined ? "" : text.trim().replace(/^`+(.*?)`+$/, "$1");
  const [, count, unit] = WINDOW.exec(given) ?? [];
  if (count === undefined) return `the window ${given === "" ? "is missing" : `"${given}" is not a number of minutes, hours or days, such as 30m, 6h or 7d`}`;
  const ms = Number(count) * (unit === "m" ? MINUTE_MS : (unit === "h" ? HOUR_MS : DAY_MS));
  if (ms <= 0) return "the window is empty";
  return ms > WINDOW_MAX_MS ? "the window is longer than 31 days" : ms;
}
