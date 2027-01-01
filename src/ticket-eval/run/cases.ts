/**
 * The cases a run covers, read from their folders.
 */
import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { BUILDER_DIR, CASE_FILE, casesDirectory, HELD_OUT_DIR } from "../capture/capture.ts";
import type { Builder, CaseRecord } from "../capture/case.types.ts";
import { jsonOf } from "../fields.ts";
import type { CaseChoice, CaseInput } from "./run.types.ts";
import { readScoring } from "./scoring/scoring-file.ts";

/**
 * The cases a run covers under `stateDirectory`: those named in `cases`, else every case of the `set`. THROWS when there is none, and on a name with no case.
 * @param stateDirectory the board's state directory
 * @param asked what a person asked for
 * @param asked.cases the ticket keys named
 * @param asked.set the set asked for, when none is named
 */
export function selectedCases(stateDirectory: string, { cases, set }: CaseChoice): CaseInput[] {
  const directory = casesDirectory(stateDirectory);
  const isNamed = cases.length > 0;
  const keys = isNamed ? [...new Set(cases)] : capturedKeys(directory);
  const found = keys.map((key) => readCaseInput(join(directory, key), key));
  const selected = isNamed ? found : found.filter(({ split }) => split === (set ?? "development"));
  if (selected.length === 0) throw new Error(`no case to run in ${directory}: capture one with \`atomaut eval capture <KEY>\``);
  return selected;
}

export const capturedKeys = (directory: string): string[] =>
  existsSync(directory) ? readdirSync(directory).filter((name) => !name.startsWith(".")).toSorted((a, b) => a.localeCompare(b)) : [];

/** The case `key` in `folder`: what its `builder/` says, and its held-out tests. */
function readCaseInput(folder: string, key: string): CaseInput {
  if (!existsSync(join(folder, CASE_FILE))) throw new Error(`there is no case ${key}`);
  const record = jsonIn(folder, CASE_FILE) as CaseRecord;
  if (record.version !== 1) throw new Error(`${folder} is not a case of version 1`);
  const ticket = readFileSync(join(folder, BUILDER_DIR, "ticket.md"), "utf8");
  return {
    key, split: record.split, folder, description: ticket.slice(ticket.indexOf("\n") + 1).trim(),
    ...builderFacts(jsonIn(folder, join(BUILDER_DIR, "builder.json")) as Builder),
    testsDiff: readFileSync(join(folder, HELD_OUT_DIR, "tests.diff"), "utf8"),
    scoring: readScoring(folder),
  };
}

const jsonIn = (folder: string, path: string): unknown => jsonOf(readFileSync(join(folder, path), "utf8"), join(folder, path));

/** The facts of `builder.json` that a run uses: of its `ticket`, `repository`, `preWorkCommit`, `environment`, `check`, `budgets` and `attachments`. */
function builderFacts({ ticket, repository, preWorkCommit, environment, check, budgets, attachments }: Builder) {
  return {
    title: ticket.title, repository, preWorkCommit, packageManager: environment.packageManager,
    check: check?.command ?? null, trialMinutes: budgets.trialMinutes, attachments,
  };
}

/** Copies the files of the case's `builder/files`, under `caseFolder`, into `folder`, and answers their new paths. */
export function copyAttachments({ folder: caseFolder }: Pick<CaseInput, "folder">, folder: string): string[] {
  const files = join(caseFolder, BUILDER_DIR, "files");
  if (!existsSync(files)) return [];
  return readdirSync(files).map((name) => {
    cpSync(join(files, name), join(folder, name));
    return join(folder, name);
  });
}
