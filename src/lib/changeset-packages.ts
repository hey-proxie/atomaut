/**
 * A CHANGESET MUST NAME A PACKAGE OF THIS WORKSPACE (HEY-303). `changeset version` stops on one that does not, so a single wrong name merged to `main` stops every release after it, and
 * the `changeset-required` check only asks that a changeset exists. What `changeset version` reads is read here the same way (`@changesets/parse`): the files, the frontmatter, the bump levels.
 *
 * THE WORKSPACE IS THE ROOT PACKAGE ALONE (ADR 0023). A `pnpm-workspace.yaml` that lists more is refused, not guessed at.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parse } from "yaml";
import { isRecord } from "./is-record.ts";

const CHANGESET_DIRECTORY = ".changeset";
/** The markdown files `changeset version` does not read as changesets. */
const NOT_A_CHANGESET = /^(?:\..*|readme\.md|AGENTS\.md|CLAUDE\.md|GEMINI\.md)$/i;
const FRONTMATTER = /^\s*---([^]*?)\r?\n\s*---[ \t\r]*(?:\n|$)/;
const BUMP_LEVELS: readonly unknown[] = ["major", "minor", "patch", "none"];
/** The frontmatter key `@changesets/parse` takes as metadata and not as a package. */
const METADATA_KEY = "_";

/**
 * What stops `changeset version` in the checkout at `root`, one sentence for each problem.
 * @param root the checkout to read
 * @returns the sentences; empty when every changeset is good, or there is no `.changeset/`
 */
export function changesetPackageProblems(root: string): string[] {
  const files = changesetFiles(join(root, CHANGESET_DIRECTORY));
  if (files.length === 0) return [];
  const extra = listedBeyondRoot(root);
  if (extra.length > 0) return [`pnpm-workspace.yaml lists ${extra.join(", ")} beside the root: the changeset check knows only the root package and must learn the new ones`];
  const name = rootPackageName(root);
  return files.flatMap((file) => fileProblems(root, `${CHANGESET_DIRECTORY}/${file}`, name));
}

/** The changeset files in `directory` and its `pre/`, relative to `directory`; none when there is no directory. */
function changesetFiles(directory: string): string[] {
  const listed = ["", "pre"].flatMap((folder) => {
    const path = join(directory, folder);
    return existsSync(path) ? readdirSync(path).map((file) => join(folder, file)) : [];
  });
  return listed.filter((file) => file.endsWith(".md") && !NOT_A_CHANGESET.test(basename(file))).sort();
}

/** The entries of `pnpm-workspace.yaml`'s `packages` of the checkout at `root`, other than the root itself. */
function listedBeyondRoot(root: string): string[] {
  const path = join(root, "pnpm-workspace.yaml");
  if (!existsSync(path)) return [];
  const settings: unknown = parse(readFileSync(path, "utf8"));
  const packages = isRecord(settings) && Array.isArray(settings.packages) ? settings.packages : [];
  return packages.map(String).filter((entry) => entry !== ".");
}

/** The `name` of the `package.json` in `root`. */
function rootPackageName(root: string): string {
  const manifest: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (isRecord(manifest) && typeof manifest.name === "string") return manifest.name;
  throw new Error(`${join(root, "package.json")} has no name, so no changeset can be checked against it`);
}

/** The problems of the changeset at `file` (relative to `root`), where `name` is the one package it may name. */
function fileProblems(root: string, file: string, name: string): string[] {
  const releases = releasesOf(readFileSync(join(root, file), "utf8"));
  if (typeof releases === "string") return [`${file} ${releases}`];
  return Object.entries(releases).flatMap(([named, level]) => {
    if (named !== name) return [`${file} names "${named}", which is not a package of this workspace: write "${name}"`];
    return BUMP_LEVELS.includes(level) ? [] : [`${file} gives "${named}" the bump level "${String(level)}": write major, minor, patch or none`];
  });
}

/** The packages the frontmatter of `contents` names with their bump levels, or why it cannot be read. */
function releasesOf(contents: string): Record<string, unknown> | string {
  const frontmatter = FRONTMATTER.exec(contents)?.[1];
  if (frontmatter === undefined) return 'has no frontmatter: start it with the package and bump level between two "---" lines';
  return releasesInYaml(frontmatter);
}

/** The releases the YAML `frontmatter` lists, or why it cannot be read. */
function releasesInYaml(frontmatter: string): Record<string, unknown> | string {
  try {
    return releasesInMap(parse(frontmatter));
  } catch (cause) {
    return `has frontmatter that is not YAML: ${(cause as Error).message.split("\n")[0]}`;
  }
}

/** The releases of the `parsed` frontmatter, without the metadata key; an empty frontmatter names none. */
function releasesInMap(parsed: unknown): Record<string, unknown> | string {
  if (parsed === null) return {};
  if (!isRecord(parsed) || Array.isArray(parsed)) return "has frontmatter that is not a list of `package: level` lines";
  return Object.fromEntries(Object.entries(parsed).filter(([key]) => key !== METADATA_KEY));
}
