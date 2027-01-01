/** `atomaut doctor --instructions`: which written rules of a repository are really enforced. It reads files, runs no test and writes nothing. */
import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Audit } from "./audit.types.ts";
import { auditText } from "./audit-report.ts";
import { classify } from "./classify.ts";
import { findRules } from "./find-rules.ts";
import type { AuditOutput } from "./instruction-audit.types.ts";
import { readRegister } from "./register.ts";

const INSTRUCTION_FILES = "**/{AGENTS,CLAUDE}.md";
const COULD_NOT_RUN = 2;

/**
 * Prints the audit of the repository around `from` and answers the exit code: 0 when it ran, whatever it found, and 2 when it could not.
 * @param from the folder the command was started in
 * @param output how to print
 * @param output.format `json` for the same data as JSON
 */
export async function instructionAuditCommand(from: string, output: AuditOutput): Promise<number> {
  try {
    await printAudit(from, output);
    return 0;
  } catch (error) {
    console.error(`doctor --instructions could not run: ${(error as Error).message}`);
    return COULD_NOT_RUN;
  }
}

async function printAudit(from: string, { format }: AuditOutput): Promise<void> {
  const audit = await auditInstructions(repositoryRoot(from));
  console.log(format === "json" ? JSON.stringify(audit, null, 2) : auditText(audit));
}

/**
 * The audit of the repository at `root`. It throws when there is nothing to audit or the register cannot be read.
 * @param root the repository's root
 */
export async function auditInstructions(root: string): Promise<Audit> {
  const register = readRegister(root);
  const found = globSync(INSTRUCTION_FILES, { cwd: root, exclude: (path) => path.endsWith("node_modules") });
  const named = register?.entries.map((entry) => entry.source) ?? [];
  const sources = [...new Set([...found.toSorted((a, b) => a.localeCompare(b)), ...named])].filter((source) => existsSync(join(root, source)));
  if (sources.length === 0) throw new Error(`no AGENTS.md or CLAUDE.md under ${root}`);
  const texts = new Map(sources.map((source) => [source, readFileSync(join(root, source), "utf8")]));
  const rules = [...texts].flatMap(([source, text]) => findRules(source, text));
  return classify(root, { rules, texts }, register);
}

/**
 * The nearest folder from `from` upward that is a checkout's root, else `from`.
 * @param from the folder the command was started in
 */
function repositoryRoot(from: string): string {
  for (let folder = from; folder !== dirname(folder); folder = dirname(folder)) {
    if (existsSync(join(folder, ".git"))) return folder;
  }
  return from;
}
