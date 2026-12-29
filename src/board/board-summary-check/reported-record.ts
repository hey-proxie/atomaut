/**
 * The record of reported figures, `docs/board/reported`: where it is, and how its directory reads as one object, from the working tree or from `origin/main`.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { REPORTED_KINDS, ROOT } from "../board-data.ts";
import type { RecordReader } from "./reported-record.types.ts";

export const REPORTED = "docs/board/reported";

export function localReportedPaths(localDirectory: string): string[] {
  if (!existsSync(localDirectory)) return [];
  const kindPaths = REPORTED_KINDS.flatMap((kind) => (existsSync(path.join(localDirectory, kind))
    ? readdirSync(path.join(localDirectory, kind)).map((f) => `${REPORTED}/${kind}/${f}`) : []));
  return existsSync(path.join(localDirectory, "meta.json")) ? [...kindPaths, `${REPORTED}/meta.json`] : kindPaths;
}

export function localRecordText(localDirectory: string, localPaths: string[]): string | null {
  return existsSync(localDirectory)
    ? JSON.stringify(assembleReported((relativePath) => readFileSync(path.join(ROOT, relativePath), "utf8"), localPaths))
    : null;
}

export function remoteRecordText(files: Map<string, string> | null): string | null {
  return files === null ? null
    : JSON.stringify(assembleReported((relativePath) => files.get(relativePath) ?? null, files.keys().toArray()));
}

/**
 * Reassembles the directory into the one object `reportedDifferences` reads, so a reader is told the same thing whether the entries are stored in one file or many.
 * @param read reads a file's text by its path, or null when it has none
 * @param paths the paths of the record's files
 */
export function assembleReported(read: RecordReader, paths: string[]) {
  const pick = (kind: string) => paths.filter((relativePath) => relativePath.includes(`/${kind}/`) && relativePath.endsWith(".json"))
    .map((relativePath) => { const text = read(relativePath); return text === null ? null : JSON.parse(text); })
    .filter((entry) => entry !== null)
    .toSorted((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
  const metaPath = paths.find((relativePath) => relativePath.endsWith("/meta.json"));
  const metaText = metaPath ? read(metaPath) : null;
  return { ...(metaText && JSON.parse(metaText)), gates: pick("gates"),
    achievements: pick("achievements") };
}
