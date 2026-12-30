/**
 * The files a `spec` block lists: whether each exists, and whether there are few enough of them, in few enough subsystems, for one row.
 */
import type { ListedFile } from "./listed-files.types.ts";
import type { SpecMap, SpecValue } from "./spec-block-parser.types.ts";
import { finding, isBlank, isMap,REPO_PREFIX } from "./spec-findings.ts";
import type { SpecLintReport } from "./spec-findings.types.ts";

/** More than this is a row to split: each file is a thing a worker must hold in mind, and the study's Haiku runs failed on breadth. */
export const MAX_FILES = 6;
export const MAX_SUBSYSTEMS = 1;

export function checkSize(listed: ListedFile[], report: SpecLintReport): void {
  const paths = [...new Set(listed.map((one) => one.path))];
  if (paths.length > MAX_FILES) report.findings.push(finding("files", "too-many-files", `${paths.length} files listed; more than ${MAX_FILES} is a row to split`));
  const subsystems = [...new Set(paths.map(subsystemOf))];
  if (subsystems.length > MAX_SUBSYSTEMS) {
    report.findings.push(finding("files", "too-many-subsystems", `${subsystems.length} subsystems (${subsystems.join(", ")}); more than ${MAX_SUBSYSTEMS} is a row to split`));
  }
}

/**
 * The subsystem a path belongs to: its repository (a Region-style `repo:` prefix, else the row's own) and its top directory, two levels under `packages/`.
 * A test file and the source it tests are therefore one subsystem, and `.agent-org/roles/x.md` beside `atomaut:src/x.ts` are two: the split a row like that wants.
 *
 * @param path the path a row lists
 */
export function subsystemOf(path: string): string {
  const repository = REPO_PREFIX.exec(path)?.[1] ?? "";
  const segments = path.replace(REPO_PREFIX, "").split("/");
  const top = segments.length === 1 ? "." : (segments[0] === "packages" && segments.length > 2 ? `packages/${segments[1]}` : segments[0]);
  return repository === "" ? top : `${repository}:${top}`;
}

export function checkFilesExist(listed: ListedFile[], report: SpecLintReport): void {
  for (const { field, path, isNew } of listed) {
    if (!isNew) checkFileExists(field, path, report);
  }
}

function checkFileExists(field: string, path: string, report: SpecLintReport): void {
  const exists = report.deps.fileExists(path);
  if (exists === false) report.findings.push(finding(field, "file-absent", `\`${path}\` does not exist and is not marked \`new: true\``));
  else if (exists === null) report.unchecked.push(finding(field, "file-absent", `\`${path}\` could not be checked: no checkout of its repository was readable`));
}

/**
 * Every file the spec lists: `files:` and the tests path, each marked `new: true` or not. A malformed entry is a finding and not a silent drop.
 *
 * @param spec the parsed block
 * @param report the findings so far, which this adds to
 */
export function listedFiles(spec: SpecMap, report: SpecLintReport): ListedFile[] {
  const listed = listedFileEntries(spec.files, report);
  const tests = spec.tests;
  if (isMap(tests)) {
    const path = listedFile({ path: tests.path ?? null, new: tests.new ?? null }, "tests.path");
    if (path !== null) listed.push(path);
  }
  return listed;
}

function listedFileEntries(files: SpecValue | null, report: SpecLintReport): ListedFile[] {
  if (isBlank(files)) {
    report.findings.push(finding("files", "missing", "`files:` is required: list the exact paths the worker may change"));
    return [];
  }
  if (Array.isArray(files)) return listedEntries(files, report);
  report.findings.push(finding("files", "missing", "`files:` must be a list of paths"));
  return [];
}

function listedEntries(files: (SpecValue | null)[], report: SpecLintReport): ListedFile[] {
  const listed: ListedFile[] = [];
  for (const [index, entry] of files.entries()) listed.push(...listedEntry(entry, index, report));
  return listed;
}

function listedEntry(entry: SpecValue | null, index: number, report: SpecLintReport): ListedFile[] {
  const field = `files[${index}]`;
  const one = listedFile(entry, field);
  if (one !== null) return [one];
  report.findings.push(finding(field, "missing", "a file is a path, or a mapping with `path:` and optionally `new: true`"));
  return [];
}

function listedFile(entry: SpecValue | null, field: string): ListedFile | null {
  if (typeof entry === "string" && entry.trim() !== "") return { field, path: entry.trim(), isNew: false };
  if (isMap(entry) && typeof entry.path === "string" && entry.path.trim() !== "") return { field, path: entry.path.trim(), isNew: entry.new === true };
  return null;
}
