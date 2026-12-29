/**
 * The line of the report that says which atomaut made it, or why that could not be read.
 */

import type { GhRun } from "../board-data/checkout-commands.types.ts";
import { isShaped } from "../lib/shaped.ts";
import { liveToolVersion } from "../lib/versions/tool-version.ts";
import type { Thrown, ToolVersionReader } from "./tool-version-line.types.ts";

/**
 * The line a reader finds under the header to say which atomaut made this report. It calls `liveToolVersion` rather than spelling out which tag is live, because a second spelling could disagree with it.
 * A tool checkout at no release tag cannot name a version, so the report says so with the cause rather than print a guess or a blank.
 * @param run the git call in the tool checkout; `liveToolVersion` supplies its own when left out, and the test injects one
 * @returns `atomaut vX.Y.Z`
 */
export function readToolVersionLine(run?: GhRun): string {
  const tag = liveToolVersion(run);
  if (tag === null) throw new Error("no release tag points at the tool checkout's HEAD");
  return `atomaut ${tag}`;
}

/**
 * @param readVersion answers the version line, or throws, or answers nothing, when it cannot
 * @returns the version line, or a line saying why it was not read
 */
export function toolVersionParagraph(readVersion: ToolVersionReader): string {
  try {
    return versionLineOf(readVersion);
  } catch (error) {
    return `atomaut version not read: ${String(messageOf(error)).split("\n", 1)[0]}`;
  }
}

function messageOf(error: unknown): unknown {
  return (isShaped<Thrown>(error) ? error.message : undefined) ?? error;
}

function versionLineOf(readVersion: ToolVersionReader): string {
  const line = readVersion()?.trim();
  if (line) return line;
  throw new Error("the version reader answered nothing");
}
