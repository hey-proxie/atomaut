#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: run the contingency drill: clone, compose each agent's first message, from nothing but a checkout
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import type { AgentReportInput, Block, Drill, FlagReader, MemoryEntry, WorkerBlock } from "./reconstitution-drill.types.ts";

const README_REL = ".agent-org/roles/README.md";
const MEMORY_INDEX_REL = ".agent-org/roles/memory/MEMORY.md";

function main() {
  refuseUnknownFlags(["--checkout", "--clone", "--repo-url", "--json", "--out-dir"], { entry: import.meta.url, command: "node packages/agent-org/src/readings/reconstitution-drill.ts" });
  const argv = process.argv.slice(2);
  const flag: FlagReader = (name): string | undefined => argv.find((a) => a.startsWith(`${name}=`))?.split("=").slice(1).join("=");
  const has = (name: string) => argv.includes(name);
  const checkoutPath = has("--clone") ? cloneForDrill(flag("--repo-url")) : (flag("--checkout") ?? process.cwd());
  const report = drillOrRefuse(checkoutPath);
  writeFirstMessages(flag("--out-dir"), report);
  if (has("--json")) console.log(JSON.stringify(report, null, 2));
  else printAgents(report);
  process.exit(report.agents.some((a) => a.gaps.length > 0) ? 1 : 0);
}

function cloneForDrill(repositoryUrlFlag: string | undefined): string {
  const repositoryUrl = repositoryUrlFlag ?? execFileSync("git", ["remote", "get-url", "origin"], { cwd: process.cwd(), env: sandboxGitEnvironment(), encoding: "utf8" }).trim();
  console.log(`cloning ${repositoryUrl} fresh...`);
  const checkoutPath = cloneFresh(repositoryUrl);
  console.log(`cloned to ${checkoutPath}`);
  return checkoutPath;
}

function drillOrRefuse(checkoutPath: string) {
  const report = runDrill(checkoutPath);
  if (!report.ok) {
    console.error(`REFUSING: ${report.gap}`);
    process.exit(1);
  }
  return report;
}

function writeFirstMessages(outDirectory: string | undefined, report: Drill): void {
  if (!outDirectory) {
    return;
  }

  mkdirSync(outDirectory, { recursive: true });
  for (const agent of report.agents) {
    if (agent.message) writeFileSync(join(outDirectory, `first-message-${agent.agent}.md`), agent.message + "\n");
  }
}

function printAgents(report: Drill): void {
  for (const agent of report.agents) printAgent(agent);
}

function printAgent(agent: Drill["agents"][number]): void {
  console.log(`\n${"=".repeat(60)}\n${agent.agent}\n${"=".repeat(60)}`);
  if (agent.gaps.length > 0) console.log(`GAPS: ${agent.gaps.join("; ")}`);
  if (agent.message) console.log(agent.message);
}

function cloneFresh(repositoryUrl: string) {
  const directory = mkdtempSync(join(tmpdir(), "a11y-reconstitution-drill-"));
  const target = join(directory, "checkout");
  execFileSync("git", ["clone", repositoryUrl, target], { env: sandboxGitEnvironment(), stdio: "pipe" });
  return target;
}

/**
 * Runs the drill against one checkout path, returning a report. Gaps are included, never thrown past: a gap that needs something only this machine has is the drill's result, not its failure.
 * @param checkoutPath the checkout to read the README, the roster and the memory index from
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the packaging test calls runDrill directly on a fixture checkout, so it stays exported
export function runDrill(checkoutPath: string) {
  const readmePath = resolve(checkoutPath, README_REL);
  if (!existsSync(readmePath)) return { ok: false, gap: `${README_REL} does not exist at ${checkoutPath} -- the drill cannot start`, agents: [] };
  const readmeSource = readFileSync(readmePath, "utf8");
  const roster = parseRoster(readmeSource);
  const messages = firstMessages(readmeSource);
  const memory = memoryEntriesOf(checkoutPath);
  const memorySection = composeMemorySection(memory);
  const agents = roster.map(({ agent, filePath }) => agentReport({ checkoutPath, agent, filePath, messages, memorySection }));
  return { ok: true, memoryEntryCount: memory.length, agents };
}

function memoryEntriesOf(checkoutPath: string) {
  const memoryIndexPath = resolve(checkoutPath, MEMORY_INDEX_REL);
  return existsSync(memoryIndexPath) ? memoryEntries(readFileSync(memoryIndexPath, "utf8")) : [];
}

function agentReport({ checkoutPath, agent, filePath, messages, memorySection }: AgentReportInput) {
  const roleFileExists = existsSync(resolve(checkoutPath, filePath));
  const baseMessage = messages.get(agent);
  const gaps = [];
  if (!roleFileExists) gaps.push(`role file missing: ${filePath}`);
  if (!baseMessage) gaps.push(`no "first message" block found for \`${agent}\` in ${README_REL}`);
  return { agent, filePath, gaps, message: baseMessage ? baseMessage + memorySection : null };
}

/**
 * Repeats `roster()` in `packages/lab/src/packaging/roles-readme.test.ts` rather than importing it: that file is not a module, so importing it would couple two unrelated units.
 * The role file's path is derived from `README_REL`, not spelled, because a spelled directory broke when `docs/roles` moved into the package.
 * This script's own test pins the two equal against a realistic fixture.
 * @param readmeSource the README's text
 */
function parseRoster(readmeSource: string) {
  const rows = [];
  for (const line of readmeSource.split("\n")) {
    const row = rosterRowOf(line);
    if (row !== undefined) rows.push(row);
  }
  return rows;
}

function rosterRowOf(line: string) {
  const match = /^\|\s*(.+?)\s*\|\s*`([^`]+)`\s*\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*(.+?)\s*\|$/.exec(line);
  if (!match) return undefined;
  const [, role, agent, , linkPath] = match;
  if (role === "role") return undefined;
  return { agent, filePath: join(dirname(README_REL), linkPath) };
}

/**
 * Finds the "first message" blockquote for one agent name under README's own
 * "## The first message for each agent, ready to paste" section. Two header shapes exist there:
 * a single backtick-quoted agent (`` **`orchestrator`:** ``), and one shared worker template
 * (`` **Each worker** (`worker-audit`, ...): ``) whose body uses `<name>` as a placeholder.
 * @param readmeSource the README's text
 */
function firstMessages(readmeSource: string) {
  const lines = readmeSource.split("\n");
  const messages: Map<string, string> = new Map();
  let worker: WorkerBlock | undefined;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const block = blockAt(lines, lineIndex);
    if (block?.kind === "single") messages.set(block.agent, block.text);
    else if (block?.kind === "worker") worker = block;
  }
  addWorkerMessages(messages, worker);
  return messages;
}

function blockAt(lines: string[], lineIndex: number): Block | undefined {
  const single = lines[lineIndex].match(/^\*\*`([^`]+)`:\*\*$/);
  const worker = lines[lineIndex].match(/^\*\*Each worker\*\* \(([^)]+)\):$/);
  if (!single && !worker) return undefined;
  const text = quotedLinesAfter(lines, lineIndex).join("\n");
  if (single) return { kind: "single", agent: single[1], text };
  if (worker) return { kind: "worker", names: worker[1].matchAll(/`([^`]+)`/g).map((match) => match[1]).toArray(), text };
  return undefined;
}

function quotedLinesAfter(lines: string[], lineIndex: number): string[] {
  const body = [];
  let quoteIndex = lineIndex + 1;
  while (quoteIndex < lines.length && lines[quoteIndex].startsWith("> ")) {
    body.push(lines[quoteIndex].slice(2));
    quoteIndex++;
  }
  return body;
}

function addWorkerMessages(messages: Map<string, string>, worker: WorkerBlock | undefined): void {
  if (!worker?.text) return;
  for (const name of worker.names) messages.set(name, worker.text.replaceAll("<name>", () => name));
}

/**
 * Reuses MEMORY.md's own `- [Title](file) — hook` index shape rather than re-deriving it.
 * @param indexSource the text of MEMORY.md
 */
function memoryEntries(indexSource: string) {
  const entries: MemoryEntry[] = [];
  for (const line of indexSource.split("\n")) {
    const match = line.match(/^- \[([^\]]+)\]\([^)]+\) — (.+)$/);
    if (match) entries.push({ title: match[1], hook: match[2] });
  }
  return entries;
}

function composeMemorySection(entries: MemoryEntry[]) {
  if (entries.length === 0) {
    return "\n\n(No accumulated memory found at " + MEMORY_INDEX_REL + " -- a real gap, not expected.)";
  }
  const lines = entries.map((entry) => `  - ${entry.title} -- ${entry.hook}`);
  return `\n\nBefore anything else, skim ${MEMORY_INDEX_REL} (${entries.length} entr${entries.length === 1 ? "y" : "ies"}) `
    + `for lessons already learned; do not re-derive them:\n${lines.join("\n")}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main();
}
