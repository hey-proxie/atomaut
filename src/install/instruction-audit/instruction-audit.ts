/** `atomaut doctor --instructions`: which written rules of a repository are really enforced. It reads files, runs no test and writes nothing. */
import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Audit, Register } from "./audit.types.ts";
import { auditText } from "./audit-report.ts";
import { briefBlocks } from "./brief-rules.ts";
import { classify } from "./classify.ts";
import { blocksOf, rulesIn, withoutFrontMatter } from "./find-rules.ts";
import type { Block } from "./find-rules.types.ts";
import type { AuditOutput } from "./instruction-audit.types.ts";
import { readRegister } from "./register.ts";

const INSTRUCTION_FILES = "**/{AGENTS,CLAUDE,SKILL}.md";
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
 * The audit of the repository at `root`. It throws when there is nothing to audit, or the register or the briefs it names cannot be read.
 * @param root the repository's root
 */
export async function auditInstructions(root: string): Promise<Audit> {
  const register = readRegister(root);
  const blocks = new Map([...fileBlocks(root, register), ...(register?.briefs === undefined ? [] : await briefBlocks(root, register.briefs))]);
  if (blocks.size === 0) throw new Error(`no AGENTS.md, CLAUDE.md or SKILL.md under ${root}`);
  const rules = [...blocks].flatMap(([source, found]) => rulesIn(source, found));
  return classify(root, { rules, blocks }, register);
}

/**
 * The paragraphs of each instruction file of the repository, and of each file an entry quotes that is no source of the briefs.
 * @param root the repository's root
 * @param register its register, or null when it has none
 */
function fileBlocks(root: string, register: Register | null): [string, Block[]][] {
  const found = globSync(INSTRUCTION_FILES, { cwd: root, exclude: (path) => path.endsWith("node_modules") });
  const isBriefSource = (source: string): boolean => register?.briefs !== undefined && source.startsWith(`${register.briefs.writtenIn}/`) && source.endsWith(".ts");
  const named = register?.entries.map((entry) => entry.source).filter((source) => !isBriefSource(source)) ?? [];
  const sources = [...new Set([...found.toSorted((a, b) => a.localeCompare(b)), ...named])].filter((source) => existsSync(join(root, source)));
  return sources.map((source) => [source, blocksOf(proseOf(root, source))]);
}

/**
 * The text of the instruction file `source` of the repository at `root`, without a skill's front matter.
 * @param root the repository's root
 * @param source the file's path from it
 */
function proseOf(root: string, source: string): string {
  const text = readFileSync(join(root, source), "utf8");
  return source.endsWith("SKILL.md") ? withoutFrontMatter(text) : text;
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
