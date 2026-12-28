/**
 * A CHANGESET MUST NAME A PACKAGE OF THIS WORKSPACE (HEY-303). `changeset version` stops on one that does not, so a single wrong name merged to `main` stops every release after it, and
 * the `changeset-required` check only asks that a changeset exists. What `changeset version` reads is read here the same way (`@changesets/parse`): the files, the frontmatter, the bump levels.
 *
 * THE WORKSPACE IS THE ROOT PACKAGE ALONE (ADR 0023). A `pnpm-workspace.yaml` that lists more is refused, not guessed at.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import { parse } from "yaml";

import { isRecord } from "../values/is-record.ts";

const CHANGESET_DIRECTORY = ".changeset";
/** The markdown files `changeset version` does not read as changesets: these in any case, and {@link INSTRUCTION_FILES} only as spelled. */
const DOT_FILE_OR_README = /^(?:\..*|readme\.md)$/i;
const INSTRUCTION_FILES: ReadonlySet<string> = new Set(["AGENTS.md", "CLAUDE.md", "GEMINI.md"]);
/** `@changesets/parse`'s own pattern: it is not tied to the start of the file. */
const FRONTMATTER = /\s*---([^]*?)\r?\n\s*---\s*(?:\n|$)/;
const BUMP_LEVELS: ReadonlySet<unknown> = new Set(["major", "minor", "patch", "none"]);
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
  const workspace = workspaceProblem(root);
  if (workspace !== null) return [workspace];
  const name = rootPackageName(root);
  return files.flatMap((file) => fileProblems(root, `${CHANGESET_DIRECTORY}/${file}`, name));
}

/** The changeset files in `directory` and its `pre/`, relative to `directory`; none when there is no directory. */
function changesetFiles(directory: string): string[] {
  const listed = ["", "pre"].flatMap((folder) => {
    const path = join(directory, folder);
    return existsSync(path) ? readdirSync(path).map((file) => join(folder, file)) : [];
  });
  return listed.filter((file) => isChangeset(basename(file))).toSorted((a, b) => (a < b ? -1 : Number(a > b)));
}

/** Whether `changeset version` reads the file `name` as a changeset. */
function isChangeset(name: string): boolean {
  return name.endsWith(".md") && !DOT_FILE_OR_README.test(name) && !INSTRUCTION_FILES.has(name);
}

/** Why the `pnpm-workspace.yaml` of the checkout at `root` does not make the root its one package, or null when it does. */
function workspaceProblem(root: string): string | null {
  const listed = listedPackages(root);
  if (listed === null) return null;
  if (listed.length === 0) return "pnpm-workspace.yaml lists no package, so `changeset version` finds none: list '.'";
  const extra = listed.filter((entry) => entry !== "." && entry !== "./");
  if (extra.length === 0) return null;
  return `pnpm-workspace.yaml lists ${extra.join(", ")} beside the root: the changeset check knows only the root package and must learn the new ones`;
}

/** The `packages` of the `pnpm-workspace.yaml` in `root`, or null when there is no file or no list. */
function listedPackages(root: string): string[] | null {
  const path = join(root, "pnpm-workspace.yaml");
  if (!existsSync(path)) return null;
  const settings: unknown = parse(readFileSync(path, "utf8"));
  return isRecord(settings) && Array.isArray(settings.packages) ? settings.packages.map(String) : null;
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
    if (named !== name) return `${file} names "${named}", which is not a package of this workspace: write "${name}"`;
    return BUMP_LEVELS.has(level) ? [] : `${file} gives "${named}" the bump level "${String(level)}": write major, minor, patch or none`;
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
  } catch (error) {
    return `has frontmatter that is not YAML: ${(error as Error).message.split("\n", 1)[0]}`;
  }
}

/** The releases of the `parsed` frontmatter, without the metadata key; an empty frontmatter names none. */
function releasesInMap(parsed: unknown): Record<string, unknown> | string {
  if (parsed === null) return {};
  if (!isRecord(parsed)) return "has frontmatter that is not a list of `package: level` lines";
  const metadata = parsed[METADATA_KEY];
  const releases = Object.fromEntries(Object.entries(parsed).filter(([key]) => key !== METADATA_KEY));
  const isMap = typeof metadata === "object" && metadata !== null;
  if (metadata !== undefined && !isMap) return `has a "${METADATA_KEY}" key that is not a map: it holds metadata, not a package`;
  return releases;
}
