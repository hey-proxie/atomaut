/**
 * Split out of `src/spec-lint.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: CONCRETE_VALUE, DOUBLE_QUOTED, LintDeps, MAX_FILES, Rule, SINGLE_QUOTED, SPEC_FIELDS, SPEC_REVIEW_THRESHOLD, SPEC_REVIEW_WAKE, SpecValue, UNDERSPECIFIED_DAILY_LIMIT, UNNAMED_FIELD, VAGUE_PHRASES, VERBATIM_FIELDS, bashParses, executableOnPath, fieldOf, flowItems, flowList, inWindow, isBlank, quoted, refuse, scalar, segmentsOf, specLintFlagOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { spawnSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * `rows.specLint` of a project declaration's TEXT: on only when exactly `true`, so absent, unreadable and mistyped are all OFF. OFF is the flag's own meaning of
 * "I could not tell", because a lint that refuses promotions on a declaration it could not read would stop the board for a typo.
 */
export function specLintFlagOf(declarationText: string): boolean {
  try {
    return JSON.parse(declarationText)?.rows?.specLint === true;
  } catch {
    return false;
  }
}

export type SpecValue = string | boolean | null | SpecValue[] | { [key: string]: SpecValue };

const DOUBLE_QUOTED = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/;

const SINGLE_QUOTED = /^'((?:[^']|'')*)'\s*(?:#.*)?$/;

/** The refusals the row names, one rule each. `unreadable`, `multiple-blocks` and `missing` are the structure the lint needs before it can ask any of them. */
export type Rule = "unreadable" | "multiple-blocks" | "missing" | "file-absent" | "no-assertion" | "run-not-executable" | "run-misses-tests"
  | "vague" | "too-many-files" | "too-many-subsystems" | "empty-out-of-scope";

/** The three facts the lint asks the machine. `null` is "could not tell" in each, and is never read as `false`. */
export type LintDeps = {
  /** `path` may carry a Region-style `repo:` prefix. */
  fileExists: (path: string) => boolean | null;
  onPath: (executable: string) => boolean | null;
  /** Does `command` PARSE as shell, without running it. */
  shellParses: (command: string) => boolean | null;
};

/** More than this is a row to split: each file is a thing a worker must hold in mind, and the study's Haiku runs failed on breadth. */
export const MAX_FILES = 6;

/** The fields a spec block has, in the order a reader meets them; also the vocabulary an "underspecified" stop names one from. */
export const SPEC_FIELDS = Object.freeze(["files", "tests.path", "tests.cases", "tests", "run", "out_of_scope", "errors", "examples"] as const);

/** `errors` and `examples` are VERBATIM output, so the vague-phrase scan leaves them alone: an `etc.` inside a pasted message is the message's. */
export const VERBATIM_FIELDS = new Set(["errors", "examples"]);

export const isBlank = (value: SpecValue | undefined): boolean => value === undefined || value === null || (typeof value === "string" && value.trim() === "")
  || (Array.isArray(value) && value.length === 0);

/** A `then` is an assertion only when it names a VALUE a test can compare: a quoted string, a code span, a number, or null/true/false/empty. */
export const CONCRETE_VALUE = /`[^`]+`|"[^"]+"|'[^']+'|\b\d+\b|\b(?:null|undefined|true|false|empty)\b|\[\s*\]|\{\s*\}/i;

/**
 * The phrases the row names. `handle edge cases` is allowed when it is followed by a colon and the cases, which is what "without a list" means; the other
 * three are never a spec, because each stands where the thing itself should be.
 */
export const VAGUE_PHRASES: readonly { name: string; pattern: RegExp }[] = Object.freeze([
  { name: "TBD", pattern: /\bTBD\b/i },
  { name: "etc.", pattern: /\betc\b\.?/i },
  { name: "as appropriate", pattern: /\bas appropriate\b/i },
  { name: "handle edge cases", pattern: /\bhandle (?:the |all )?edge[- ]cases?\b(?!\s*:\s*\S)/i },
]);

/** The command split at the `&&`, `||`, `;`, `|` and newlines that are not inside a quote. */
export function segmentsOf(command: string): string[] {
  const segments: string[] = [];
  let quote = "";
  let current = "";
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    const opensQuote = quote === "" && (char === "'" || char === '"');
    if (opensQuote) quote = char;
    else if (char === quote) quote = "";
    const operator = quote === "" ? /^(?:&&|\|\||;|\||\n)/.exec(command.slice(index))?.[0] : undefined;
    if (operator === undefined) {
      current += char;
    } else {
      segments.push(current);
      current = "";
      index += operator.length - 1;
    }
  }
  return [...segments, current].map((segment) => segment.trim()).filter((segment) => segment !== "");
}

/** `bash -n`: PARSES, does not run. `null` when bash itself could not be started. */
export function bashParses(command: string): boolean | null {
  const result = spawnSync("bash", ["-n", "-c", command], { encoding: "utf8", timeout: 5000 });
  return result.error === undefined && result.status !== null ? result.status === 0 : null;
}

/** Is `name` an executable file on `PATH`, or (when it has a `/`) at that path. */
export function executableOnPath(name: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const candidates = name.includes("/") ? [name.replace(/^~(?=\/)/, env.HOME ?? "~")] : (env.PATH ?? "").split(delimiter).filter((dir) => dir !== "").map((dir) => join(dir, name));
  return candidates.some((candidate) => {
    try {
      accessSync(candidate, constants.X_OK);
      return true;
    } catch {
      return false; // not there, or not executable: `false` is the answer, and the only one this question has
    }
  });
}

/** Woken when a spec scores below {@link SPEC_REVIEW_THRESHOLD}: the first reader for rows and process. */
export const SPEC_REVIEW_WAKE = "product-manager";

/** A score below this warns. On the provider's 1..5 scale, 3 is "an engineer would have to ask"; 1 and 2 are the readings that are a warning. */
export const SPEC_REVIEW_THRESHOLD = 3;

/** A field above this many stops in a day files a class row, to tighten the lint or the spec writer's prompt. */
export const UNDERSPECIFIED_DAILY_LIMIT = 2;

/** A stop that names no field in {@link SPEC_FIELDS} is counted here, never dropped: "which field" being unanswered is itself the finding. */
export const UNNAMED_FIELD = "unnamed";

/**
 * Whether `at` falls inside the window: at or past `since`, and before `until`. PURE.
 * @param at the comment's time, when it parsed
 * @param since the window's start
 * @param until the window's end
 * @returns whether `at` falls inside the window
 */
export function inWindow(at: number, since: number, until: number): boolean {
  return at >= since && at < until;
}

/** The spec field a stop's token names: `tests.cases[2].then` is `tests.cases`, `` `Files` `` is `files`, and anything else is {@link UNNAMED_FIELD}. */
export function fieldOf(token: string): string {
  // Only emphasis markers go: an underscore INSIDE `out_of_scope` is the field's name, so only edge underscores (`_files_`) are stripped.
  const cleaned = token.toLowerCase().replace(/[`*]/g, "").trim().replace(/^_+|_+$/g, "").replace(/\[\d+\]/g, "");
  return SPEC_FIELDS.find((field) => cleaned === field || cleaned.startsWith(`${field}.`)) ?? UNNAMED_FIELD;
}

function flowList(text: string, no: number): SpecValue[] {
  if (!text.endsWith("]")) refuse(no, "a `[` list that does not close on its line; write one item per `- ` line");
  return flowItems(text.slice(1, -1)).map((item) => {
    if (/^\s*[[{]/.test(item)) refuse(no, "a list inside a flow list; write one item per `- ` line");
    return scalar(item, no);
  });
}

/** Splits a flow list's inside on the commas that are not inside a quote. */
function flowItems(inside: string): string[] {
  const items: string[] = [];
  let quote = "";
  let current = "";
  for (const char of inside) {
    if (quote === "" && char === ",") {
      items.push(current);
      current = "";
      continue;
    }
    const opensQuote = quote === "" && (char === '"' || char === "'");
    if (opensQuote) quote = char;
    else if (char === quote) quote = "";
    current += char;
  }
  return current.trim() === "" && items.length === 0 ? [] : [...items, current];
}

/** The reader refuses what it cannot read: `line` is counted from the first line of the block. */
export function refuse(line: number, reason: string): never {
  throw Object.assign(new Error(reason), { specLine: line });
}

export function scalar(raw: string, no: number): SpecValue {
  const text = raw.trim();
  if (text.startsWith("[")) return flowList(text, no);
  if (/^["']/.test(text)) return quoted(text, no);
  if (/^[{|>&*!%@`]/.test(text)) refuse(no, `a value starting with \`${text[0]}\`, which YAML reserves; write it as a quoted string`);
  const plain = text.replace(/\s+#.*$/, "");
  if (/:(\s|$)/.test(plain)) refuse(no, "a plain value containing `: `; quote it");
  if (plain === "true" || plain === "false") return plain === "true";
  return plain === "null" || plain === "~" ? null : plain;
}

function quoted(text: string, no: number): string {
  const double = DOUBLE_QUOTED.exec(text);
  if (double !== null) {
    try {
      return JSON.parse(`"${double[1]}"`);
    } catch (cause) {
      throw Object.assign(new Error("a double-quoted value with an escape this reader cannot read", { cause }), { specLine: no });
    }
  }
  const single = SINGLE_QUOTED.exec(text);
  return single === null ? refuse(no, "a quoted value that is not closed on its line") : single[1].replace(/''/g, "'");
}
