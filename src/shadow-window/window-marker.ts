/**
 * The window's marker: what it says, and the refusals that keep every write of the runner out of the live directory.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { refuseLiveStateDirectory } from "../readings/shadow-gate.ts";
import { SHADOW_WINDOW_MARKER } from "../readings/shadow-reads.ts";
import type { WindowMarker, WindowWritePaths } from "./window-marker.types.ts";

/**
 * What the marker says: T0, and the two ends derived from it. The marker is `{ schema, t0, tEnd, hardStop, ... }`; one with no readable T0 REFUSES,
 * because a marker made by `touch` opens the live gate's tap and leaves the runner with no clock to stop by.
 * @param liveDirectory the live state directory, which holds the marker
 * @returns the marker's T0 and ends, or `null` when there is no marker: the window is not open
 */
export function readWindowMarker(liveDirectory: string): WindowMarker | null {
  const path = join(liveDirectory, SHADOW_WINDOW_MARKER);
  if (!existsSync(path)) return null;
  const marker = parsedMarkerOf(path, readFileSync(path, "utf8"));
  if (typeof marker?.t0 !== "string" || Number.isNaN(Date.parse(marker.t0))) {
    // eslint-disable-next-line unicorn/prefer-type-error -- the CLI prints this refusal, so the class stays Error and its printed name does not change
    throw new Error(`REFUSING: ${path} carries no T0 (a UTC timestamp in \`t0\`), so the window has no clock to stop by`);
  }
  return { t0: marker.t0, tEnd: String(marker.tEnd), hardStop: String(marker.hardStop) };
}

function parsedMarkerOf(path: string, text: string) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`REFUSING: ${path} exists but is not JSON, so the window has no T0 to stop by; \`--arm\` writes it, nothing else should`, { cause: error });
  }
}

/**
 * Every refusal this invocation can make, made BEFORE a single read of the live directory. Both paths are refused inside the live directory,
 * because either would be a write there.
 * @param given the paths this invocation writes to
 * @param given.liveDir the live state directory, read only
 * @param given.copyDir the copy the candidate reads
 * @param given.recordPath the diff record
 */
export function refuseBeforeReading({ liveDir, copyDir, recordPath }: WindowWritePaths) {
  refuseLiveStateDirectory(copyDir, { liveStateDir: liveDir });
  if (isInside(copyDir, liveDir)) throw new Error(`REFUSING: the copy ${copyDir} is inside the live state directory ${liveDir}; refilling it would write there.`);
  if (isInside(recordPath, liveDir)) throw new Error(`REFUSING: the diff record ${recordPath} is inside the live state directory ${liveDir}; appending to it would write there.`);
}

/**
 * @param child the path to test
 * @param parent the directory it may be inside
 */
function isInside(child: string, parent: string) {
  const relativePath = relative(realOrResolved(parent), realOrResolved(child));
  return relativePath === "" || (!relativePath.startsWith("..") && !isAbsolute(relativePath));
}

/**
 * @param path the path to resolve
 * @returns the path's real location, or its plain resolution when it does not exist yet
 */
function realOrResolved(path: string) {
  try { return realpathSync(path); } catch { return resolve(path); }
}
