/** A lint rule holds a rule of prose only when the configuration ESLint resolves has it at `error` for the file, and it reports the entry's own sample there. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { ESLint, Linter } from "eslint";

import type { Finding, LintEnforcer } from "./audit.types.ts";
import { firstLine } from "./first-line.ts";
import type { EslintModule } from "./verify-lint.types.ts";

const ERROR = 2;
const WARNING = 1;

/**
 * The ESLint installed in the repository, set up on its configuration, or null when there is none. It writes no cache, and jiti, which loads a TypeScript configuration, is told to write none either.
 * @param root the repository's root
 */
export async function loadEslint(root: string): Promise<ESLint | null> {
  process.env.JITI_FS_CACHE ??= "false";
  return installedEslint(root);
}

async function installedEslint(root: string): Promise<ESLint | null> {
  try {
    const installed = createRequire(join(root, "package.json")).resolve("eslint");
    return new (await import(pathToFileURL(installed).href) as EslintModule).ESLint({ cwd: root });
  } catch {
    return null;
  }
}

/**
 * What ESLint does about the enforcer's rule.
 * @param root the repository's root
 * @param eslint the repository's ESLint, or null when none is installed
 * @param enforcer the lint rule, the file it is about and code it must report there
 */
export async function lintFinding(root: string, eslint: ESLint | null, enforcer: LintEnforcer): Promise<Finding> {
  try {
    return eslint === null ? { state: "unverified", why: "no ESLint is installed in this repository" } : await judged(root, eslint, enforcer);
  } catch (error) {
    return { state: "unverified", why: `ESLint could not judge ${enforcer.file}: ${firstLine(error)}` };
  }
}

async function judged(root: string, eslint: ESLint, enforcer: LintEnforcer): Promise<Finding> {
  const { rule, file } = enforcer;
  const severity = await severityOf(eslint, enforcer);
  if (severity !== ERROR) return { state: "advises", why: weakReason(rule, file, severity) };
  if (!await isSampleReported(root, eslint, enforcer)) return { state: "unverified", why: `${rule} is on for ${file} but does not report the entry's sample` };
  const excused = excusedFiles(root, rule);
  return { state: "blocks", cites: `lint rule ${rule} at error for ${file}`, runs: "", ...(excused > 0 && { limit: `eslint-suppressions.json excuses ${excused} file(s)` }) };
}

const weakReason = (rule: string, file: string, severity: number): string => `${rule} ${severity === WARNING ? "only warns" : "is off"} for ${file}`;

/**
 * The severity the resolved configuration gives the rule for the file: 0 when the rule is off or absent, or the file is not linted.
 * @param eslint the repository's ESLint
 * @param enforcer the lint rule and the file
 * @param enforcer.rule the lint rule's name
 * @param enforcer.file the file the rule is about
 */
async function severityOf(eslint: ESLint, { rule, file }: LintEnforcer): Promise<number> {
  const config = await eslint.calculateConfigForFile(file) as Linter.Config | undefined;
  return (config?.rules?.[rule] as [number] | undefined)?.[0] ?? 0;
}

async function isSampleReported(root: string, eslint: ESLint, { rule, file, sample }: LintEnforcer): Promise<boolean> {
  const [result] = await eslint.lintText(sample, { filePath: join(root, file) });
  return result?.messages.some((message) => message.ruleId === rule && message.severity === ERROR) === true;
}

/**
 * How many files `eslint-suppressions.json` excuses from `rule`.
 * @param root the repository's root
 * @param rule the lint rule's name
 */
function excusedFiles(root: string, rule: string): number {
  try {
    const suppressions = JSON.parse(readFileSync(join(root, "eslint-suppressions.json"), "utf8")) as Record<string, object>;
    return Object.values(suppressions).filter((rules) => Object.keys(rules).includes(rule)).length;
  } catch {
    return 0;
  }
}
