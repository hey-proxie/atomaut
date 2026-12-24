/**
 * The marker file that tells a repository whose workflow never existed from one whose workflow was renamed or deleted. A runs read that answers writes it, and the next read takes it back.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stateEntryPath } from "../host/host-config.ts";

/** What a source's marker file holds: `present` once its runs read answered 200 (the workflow exists), `absent` once it answered 404, and when. */
export type WorkflowMarker = { state: "present" | "absent", at: number };

/**
 * NEVER THROWS INTO THE TICK: a marker that could not be written is said, and the next tick asks again.
 * @param path where the marker is written, or `null` when it cannot be resolved
 * @param marker the marker to write
 * @param report where the line about a marker that was not written goes
 */
export function writeMarker(path: string | null, marker: WorkflowMarker, report: (line: string) => void): void {
  if (path !== null) writeMarkerFile(path, marker, report);
}

function writeMarkerFile(path: string, marker: WorkflowMarker, report: (line: string) => void): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(marker));
  } catch (cause) {
    report(`trunk-red: the marker ${path} was not written (${String((cause as Error)?.message ?? cause).split("\n")[0]}), so the read is made again next tick`);
  }
}

/**
 * @param repo the repository whose marker it is
 * @param workflow the workflow whose marker it is
 * @param stateDir the state directory, or `undefined` for the default
 * @returns where the source's marker is, or `null` when the state directory cannot be resolved: the read is then made and said every tick, never thrown into the tick
 */
export function markerPathOf(repo: string, workflow: string, stateDir: string | undefined): string | null {
  try {
    return join(stateDir ?? stateEntryPath(""), `trunk-workflow-${`${repo}-${workflow}`.replace(/[^A-Za-z0-9._-]/g, "-")}`);
  } catch {
    return null;
  }
}

/**
 * @param path the marker's file, or `null` when it cannot be resolved
 * @returns the marker, or `null` when there is none or it cannot be read (an unreadable marker is no marker: the read is made and the line said)
 */
export function readMarker(path: string | null): WorkflowMarker | null {
  return path === null ? null : markerFileOf(path);
}

function markerFileOf(path: string): WorkflowMarker | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return readableMarker(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Whether the parsed marker file can be read: it names a state the marker takes, and its time is a number.
 * @param parsed the marker file's parsed content, as it was read
 * @returns whether the marker can be read
 */
function readableMarker(parsed: any): boolean {
  return (parsed?.state === "present" || parsed?.state === "absent") && Number.isFinite(parsed.at);
}
