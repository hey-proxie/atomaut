/**
 * Split out of `src/shadow-window.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: COPY_MARKER, readWindowMarker. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SHADOW_WINDOW_MARKER } from "./shadow-reads.ts";
import { SHADOW_COPY_MARKER } from "./host-config.ts";

export const COPY_MARKER = SHADOW_COPY_MARKER;

/**
 * What the marker says: T0, and the two ends derived from it. The marker is `{ schema, t0, tEnd, hardStop, ... }`; one with no readable T0 REFUSES,
 * because a marker made by `touch` opens the live gate's tap and leaves the runner with no clock to stop by.
 * @param liveDir @returns {{ t0: string, tEnd: string, hardStop: string } | null} `null` when there is no marker: the window is not open
 */
export function readWindowMarker(liveDir: string): { t0: string; tEnd: string; hardStop: string; } | null {
  const path = join(liveDir, SHADOW_WINDOW_MARKER);
  if (!existsSync(path)) return null;
  const text = readFileSync(path, "utf8");
  let marker: any;
  try {
    marker = JSON.parse(text);
  } catch (cause) {
    throw new Error(`REFUSING: ${path} exists but is not JSON, so the window has no T0 to stop by; \`--arm\` writes it, nothing else should`, { cause });
  }
  if (typeof marker?.t0 !== "string" || Number.isNaN(Date.parse(marker.t0))) {
    throw new Error(`REFUSING: ${path} carries no T0 (a UTC timestamp in \`t0\`), so the window has no clock to stop by`);
  }
  return { t0: marker.t0, tEnd: String(marker.tEnd), hardStop: String(marker.hardStop) };
}
