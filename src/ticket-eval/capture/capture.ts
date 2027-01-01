/**
 * `atomaut eval capture`: writes a past ticket as a case. `builder/` is everything a builder is given; `held-out/` is what it must never see.
 * A case holds private text, so only its owner can read it, and it is never committed.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import type { LeakPattern } from "../../lib/guards/generic-leak-patterns.types.ts";
import type { Captured, CaptureDependencies, CaseFile, CaseRecord, Found, HeldOut, Writing } from "./case.types.ts";
import { namingAny } from "./naming-any.ts";
import { readCase, testsOf } from "./read-case.ts";
import { EMAIL_ADDRESS, leftoverNames, redact } from "./redact.ts";
import { runFiles } from "./run-files.ts";
import { splitOf } from "./split.ts";

export const CASE_FILE = "case.json";
export const BUILDER_DIR = "builder";
export const HELD_OUT_DIR = "held-out";
const KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

export const casesDirectory = (stateDirectory: string): string => join(stateDirectory, "evals", "cases");

/**
 * Captures one ticket. THROWS on a key that is none, a ticket nothing is known of, a case that is there already, and a case where a secret is left after redaction.
 * @param key the ticket's key
 * @param dependencies what is read, and where the case is written
 */
export async function captureCase(key: string, dependencies: CaptureDependencies): Promise<Captured> {
  const folder = newCaseFolder(key, dependencies.stateDir);
  const found = await readCase(key, runFiles(dependencies.stateDir, key), dependencies);
  const record: CaseRecord = {
    version: 1, ticket: key, split: splitOf(key), capturedAt: new Date(dependencies.now()).toISOString(), ticketSource: found.ticket.source, incomplete: found.flags,
  };
  return writeCase({ folder, record, found }, [EMAIL_ADDRESS, ...dependencies.leakPatterns]);
}

function newCaseFolder(key: string, stateDirectory: string): string {
  if (!KEY.test(key)) throw new Error(`${key} is not a ticket key`);
  const folder = join(casesDirectory(stateDirectory), key);
  if (existsSync(folder)) throw new Error(`${folder} is there already: delete it to capture the ticket again`);
  return folder;
}

/** Redacts and scans every file of what was `found`, and `record` with it, against `patterns` before the first one is written, then puts the case in `folder` in one move. */
function writeCase({ folder, record, found }: Writing, patterns: readonly LeakPattern[]): Captured {
  const files = Object.entries(filesOf(found)).map(([path, text]) => cleaned(path, text, patterns));
  const kept = flaggingChangedTests(record, files);
  putInPlace(folder, [...files, { path: CASE_FILE, text: pretty(kept), count: 0 }]);
  return { folder, record: kept, redactions: files.reduce((total, { count }) => total + count, 0) };
}

/** Hidden tests that redaction changed may no longer run as they were written, so `record` says so when one of `files` is such a test. */
function flaggingChangedTests(record: CaseRecord, files: readonly CaseFile[]): CaseRecord {
  const isChanged = files.some(({ path, count }) => path === `${HELD_OUT_DIR}/tests.diff` && count > 0);
  return isChanged ? { ...record, incomplete: [...record.incomplete, "held-out-redacted"] } : record;
}

function cleaned(path: string, text: string, patterns: readonly LeakPattern[]): CaseFile {
  const redacted = redact(text, patterns);
  const left = leftoverNames(redacted.text, patterns);
  if (left.length > 0) throw new Error(`no case is written: ${path} still holds a ${left.join(" and a ")} after redaction`);
  return { path, ...redacted };
}

const pretty = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** Every file of the case but `case.json`, out of what was `found`, by its path in it. */
function filesOf(found: Found): Record<string, string> {
  const { heldOut } = found;
  return {
    ...builderFiles(found),
    [`${HELD_OUT_DIR}/merged.diff`]: heldOut.mergedDiff,
    [`${HELD_OUT_DIR}/tests.diff`]: testsOf(heldOut.mergedDiff),
    [`${HELD_OUT_DIR}/pulls.json`]: pretty(heldOut.pulls),
    [`${HELD_OUT_DIR}/review-comments.json`]: pretty(heldOut.reviewComments),
    [`${HELD_OUT_DIR}/later-fixes.json`]: pretty(heldOut.laterFixes),
  };
}

function builderFiles({ ticket, builder, heldOut }: Found): Record<string, string> {
  const files: Record<string, string> = {
    "builder.json": pretty(builder),
    "ticket.md": `# ${builder.ticket.key}: ${ticket.title}\n\n${ticket.text}\n`,
    ...Object.fromEntries(ticket.attachments.map((path) => [`files/${basename(path)}`, readFileSync(path, "utf8")])),
  };
  return Object.fromEntries(Object.entries(files).map(([path, text]) => [`${BUILDER_DIR}/${path}`, withoutAnswers(text, heldOut)]));
}

/** A builder's `text` with every address and commit of `heldOut` that it names replaced. */
function withoutAnswers(text: string, heldOut: HeldOut): string {
  let cleared = text;
  for (const { pattern } of namingAny(heldOut)) cleared = cleared.replaceAll(pattern, "[held out]");
  return cleared;
}

function putInPlace(folder: string, files: readonly CaseFile[]): void {
  const staging = stagingBeside(folder);
  try {
    writeAll(staging, files);
    renameSync(staging, folder);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** A new folder beside `folder`, in a parent only its owner can read. */
function stagingBeside(folder: string): string {
  const parent = dirname(folder);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  chmodSync(parent, 0o700);
  return mkdtempSync(join(parent, ".capturing-"));
}

function writeAll(folder: string, files: readonly CaseFile[]): void {
  for (const { path, text } of files) {
    mkdirSync(dirname(join(folder, path)), { recursive: true, mode: 0o700 });
    writeFileSync(join(folder, path), text, { mode: 0o600 });
  }
}
