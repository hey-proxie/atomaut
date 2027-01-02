/**
 * `atomaut eval capture --check`: reads a case back, and says what it is short of and what it keeps from a builder.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import type { LeakPattern } from "../../lib/guards/generic-leak-patterns.types.ts";
import { jsonOf } from "../fields.ts";
import { BUILDER_DIR, CASE_FILE, HELD_OUT_DIR } from "./capture.ts";
import type { CaseRecord, Flag, LaterFix, PullRecord } from "./case.types.ts";
import { namingAny } from "./naming-any.ts";
import { EMAIL_ADDRESS, leftoverNames, mapStrings } from "./redact.ts";

const MISSING: Readonly<Record<Flag, string>> = {
  "ticket-saved-later": "the ticket's text was saved after the work had begun",
  "ticket-as-now": "no text was saved at the start: this is the ticket as it reads now, and it is reported apart",
  "ticket-time-unchecked": "whether the saved text is from the start cannot be told",
  "attachments-left-out": "some of the ticket's files are not in the case",
  "no-acceptance-criteria": "the ticket states no acceptance criteria",
  "no-run-record": "no model or effort is on record",
  "no-pull-request": "no pull request is on record",
  "no-merged-pull-request": "no pull request of it merged, so there is no reference solution",
  "no-pre-work-commit": "the commit the work started from is unknown, so the case cannot be run",
  "other-repositories": "work in another repository is not in the case",
  "no-check-recipe": "the repository states no check",
  "no-hidden-tests": "the merged work changed no test",
  "held-out-redacted": "redaction changed the hidden tests, which may no longer run as written",
  "merged-diff-redacted": "redaction changed a line the merged diff needs, so it does not apply to the pre-work commit and the case cannot be scored",
};

/**
 * The report on one case. THROWS on a folder that is not a version 1 case, and on a `builder/` that holds a secret or held-out material.
 * @param folder the case's folder
 * @param leakPatterns the project's own leak patterns
 */
export function checkCase(folder: string, leakPatterns: readonly LeakPattern[]): string {
  const record = readJson(folder, CASE_FILE) as CaseRecord;
  if (record.version !== 1) throw new Error(`${folder} is not a case of version 1`);
  const builder = filesUnder(join(folder, BUILDER_DIR));
  refuseBreaches(folder, builder, [EMAIL_ADDRESS, ...leakPatterns]);
  return reportOf(folder, record, builder);
}

function reportOf(folder: string, { ticket, split, ticketSource, incomplete }: CaseRecord, builder: readonly string[]): string {
  return [
    `${ticket}: ${split} set, ticket ${ticketSource}`,
    `for the builder: ${builder.join(", ")}`,
    `held out: ${filesUnder(join(folder, HELD_OUT_DIR)).join(", ")}`,
    incomplete.length === 0 ? "missing: nothing" : "missing:",
    ...incomplete.map((flag) => `- ${flag}: ${MISSING[flag]}`),
    "",
  ].join("\n");
}

const filesUnder = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
    .toSorted((a, b) => a.localeCompare(b));

const readJson = (folder: string, path: string): unknown => jsonOf(readFileSync(join(folder, path), "utf8"), path);

/** THROWS when a file of `builder`, under the case's `folder`, holds a secret, a match of `patterns`, or the name of a held-out pull request or commit. */
function refuseBreaches(folder: string, builder: readonly string[], patterns: readonly LeakPattern[]): void {
  const answers = namingAny({
    pulls: readJson(folder, `${HELD_OUT_DIR}/pulls.json`) as PullRecord[],
    laterFixes: readJson(folder, `${HELD_OUT_DIR}/later-fixes.json`) as LaterFix[],
  });
  const broken = builder.flatMap((path) => {
    const text = wordsOf(folder, `${BUILDER_DIR}/${path}`);
    const named = answers.filter(({ pattern }) => new RegExp(pattern.source).test(text)).map(({ name }) => name);
    return [...leftoverNames(text, patterns).map((name) => `a ${name}`), ...named].map((what) => `${BUILDER_DIR}/${path} holds ${what}`);
  });
  if (broken.length > 0) throw new Error(broken.join("\n"));
}

/** The text the file `path` of the case in `folder` holds: for a JSON file its strings, as they read once parsed. */
function wordsOf(folder: string, path: string): string {
  if (!path.endsWith(".json")) return readFileSync(join(folder, path), "utf8");
  const strings: string[] = [];
  mapStrings(readJson(folder, path), (text) => {
    strings.push(text);
    return text;
  });
  return strings.join("\n");
}
