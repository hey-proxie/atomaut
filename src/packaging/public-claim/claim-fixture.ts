/**
 * The public claim the packaging tests read: the claim blocks of the README and the docs, the verbatim output of the recorded gates, and the measurement records a figure may cite.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import type { ProjectFileReader } from "./claim-fixture.types.ts";

export const REPO = HOME_CHECKOUT;

/**
 * Every file that states the measured figure belongs in this list, because a copy left out is never checked; the file a stranger is told to copy matters most.
 * CLAUDE.md is not listed: it has no claim marker and is edited directly by its maintainers, so the figure rules would answer every edit to it.
 * No other CLAUDE.md figure is guarded here, and its calibration pair is compared with the README's in the test below.
 */
export const CLAIM_FILES = ["README.md", "docs/try-it.md", "docs/github-action.md", "examples/workflow.yml"] as const;

export function claimBlockIn(file: string): string {
  const text = readFileSync(path.join(REPO, file), "utf8");
  const begin = text.indexOf("<!-- CLAIM:BEGIN");
  const end = text.indexOf("<!-- CLAIM:END");
  assert.ok(begin !== -1 && end > begin,
    `${file} has no CLAIM:BEGIN/CLAIM:END block, so nothing checks what the tool claims publicly there`);
  return text.slice(begin, end);
}

/** Every figure in the claim must appear in some gate's verbatim output, so this joins what every entry holds rather than trusting one file's shape. */
export function recordedGateOutput(): string {
  return recordedGateEntries().join("\n");
}

/** Every recorded gate entry's own verbatim output, ONE STRING PER ENTRY -- never pre-joined. #1599: the
 * in-block figure test below still wants one big string (a figure sourced anywhere is enough for the
 * measured claim proper), but a figure sourced OUTSIDE the block also has to answer "beside what", and
 * that question only makes sense per entry -- a joined string cannot say which entry a figure and an
 * outcome word came from, so it cannot tell "422 came from the same table row 'referred' names" from "422
 * happened to sit in some other entry's timestamp". */
export function recordedGateEntries(): string[] {
  const directory = path.join(REPO, "docs/board/reported/gates");
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(path.join(directory, f), "utf8")).output ?? "");
}

/** A MEASUREMENT RECORD a claim may cite instead of a gate entry (a11ign#4531, seen at the a11ign#4960 pin).
 *
 * The project replaced "under re-measurement" with the per-page capture time, dated and linked to
 * `docs/capture-cost.md`, a document that names each run and is itself headed "Measured <date>". A figure there
 * is sourced from a recorded measurement, which is what this file asks of every figure; what it does NOT accept
 * is a link to any page, so a record counts only when (1) the link resolves to a file that exists in the
 * project, and (2) that file's own opening lines say "Measured <ISO date>". The figure must then appear in the
 * record's text, so a figure the record does not hold is still refused (the controls below). */
const MEASURED_HEADING = /^Measured\s+\d{4}-\d{2}-\d{2}/m;

export const readProjectFile = (relative: string): string | undefined =>
  existsSync(path.join(REPO, relative)) ? readFileSync(path.join(REPO, relative), "utf8") : undefined;

export function citedMeasurementRecords(fromFile: string, text: string, read: ProjectFileReader): string[] {
  const directory = path.posix.dirname(fromFile);
  const records: string[] = [];
  for (const link of text.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g)) {
    const body = read(linkedProjectPath(directory, link[1]));
    if (body !== undefined && MEASURED_HEADING.test(body.split("\n").slice(0, 8).join("\n"))) records.push(body);
  }
  return records;
}

function linkedProjectPath(directory: string, target: string): string {
  return path.posix.normalize(path.posix.join(directory, target));
}

/**
 * Figures a reader would act on. Years and version-like tokens are not claims about measurement.
 * ISO dates are blanked first: a date is a claim about when, never about what was measured, and read as figures it would block the honest "under re-measurement since <date>".
 * @param text the claim text to scan
 */
export function figuresIn(text: string): string[] {
  const body = text
    .replaceAll(/<!--[\s\S]*?-->/g, " ")
    .replaceAll(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
  return [...new Set((body.match(/\b\d[\d,]*\b/g) ?? [])
    .filter((n) => !/^(19|20)\d\d$/.test(n.replaceAll(',', ""))))];
}

/** #1604: these subtests read a11ign's own public claim block, README, CLAUDE.md and docs/board/reported records (docs/project-tree-dependency.md, row 1604). The fixture project carries none of them, so they skip there and run wherever the tracked `packages/` tree is present. */
export const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture has no public claim block, README claim or recorded gate entries: these assert a11ign's own published measurements, which only the a11ign checkout carries";
