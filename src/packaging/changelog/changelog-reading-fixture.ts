/** Test support: the release fixtures of the changelog tests, and the reading of a CHANGELOG.md a release wrote. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { PackageNameManifest } from "./changelog-reading-fixture.types.ts";

export const REPO = fileURLToPath(new URL("../../../", import.meta.url));
export const CONFIG = JSON.parse(readFileSync(`${REPO}.changeset/config.json`, "utf8")) as Record<string, unknown>;
export const CHANGESET_BIN = `${REPO}node_modules/@changesets/cli/bin.js`;
export const PACKAGE_NAME = (JSON.parse(readFileSync(`${REPO}package.json`, "utf8")) as PackageNameManifest).name;

export const LAST_TAG_VERSION = "0.343.0";
export const NEXT_VERSION = "0.344.0";
export const LAST_TAG_SECTION = `## ${LAST_TAG_VERSION}\n\n### Minor Changes\n\n- 10a2cba: The section the last tag's release wrote.\n`;
export const CHANGESET_COUNT = 14;


/** One unreleased change per changeset: the first is a minor, the rest patches, so the section has both headings and the version moves by a minor. */
export function changesetSummaries(): string[] {
  return Array.from({ length: CHANGESET_COUNT }, (_, i) => `Unreleased change number ${i + 1} of ${CHANGESET_COUNT}.`);
}

/**
 * What is wrong with the CHANGELOG.md a release wrote, for the summaries it consumed; empty when the new section lists each of them once and the older section is kept.
 * @param changelog the CHANGELOG.md text a release wrote
 * @param summaries the summary of each changeset the release consumed
 */
export function changelogProblems(changelog: string, summaries: string[]): string[] {
  const section = sectionOf(changelog, NEXT_VERSION);
  if (section === undefined) return [`no "## ${NEXT_VERSION}" section`];
  return [...entryProblems(section, summaries), ...keptProblems(changelog)];
}

function entryProblems(section: string, summaries: string[]): string[] {
  const entries = section.split("\n").filter((line) => line.startsWith("- "));
  const counted = entries.length === summaries.length ? [] : [`the ${NEXT_VERSION} section lists ${entries.length} changes, not ${summaries.length}`];
  const listed = summaries.map((summary) => [summary, entries.filter((entry) => entry.endsWith(summary)).length] as const);
  return [...counted, ...listed.filter(([, hits]) => hits !== 1).map(([summary, hits]) => `"${summary}" is listed ${hits} times`)];
}

function keptProblems(changelog: string): string[] {
  const kept = changelog.indexOf(LAST_TAG_SECTION);
  if (kept === -1) return [`the ${LAST_TAG_VERSION} section the last tag wrote is not kept`];
  return changelog.indexOf(`## ${NEXT_VERSION}`) > kept ? [`the ${NEXT_VERSION} section is not above ${LAST_TAG_VERSION}`] : [];
}

/**
 * The text under `## <version>`, up to the next version's heading.
 * @param changelog the CHANGELOG.md text to search
 * @param version the version whose section is wanted
 */
function sectionOf(changelog: string, version: string): string | undefined {
  const parts = changelog.split(/^## /m);
  const section = parts.find((part) => part.startsWith(`${version}\n`));
  return section === undefined ? undefined : `## ${section}`;
}

