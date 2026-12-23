#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: run the contingency drill: clone, compose each agent's first message, from nothing but a checkout
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";

const README_REL = ".agent-org/roles/README.md";
const MEMORY_INDEX_REL = ".agent-org/roles/memory/MEMORY.md";

function main() {
  refuseUnknownFlags(["--checkout", "--clone", "--repo-url", "--json", "--out-dir"],
    { entry: import.meta.url, command: "node packages/agent-org/src/reconstitution-drill.ts" });
  const argv = process.argv.slice(2);
  const flag: (name: string) => string | undefined = (name): string | undefined => argv.find((a) => a.startsWith(`${name}=`))?.split("=").slice(1).join("=");
  const has = (name: string) => argv.includes(name);

  let checkoutPath = flag("--checkout") ?? process.cwd();
  if (has("--clone")) {
    const repoUrl = flag("--repo-url")
      ?? execFileSync("git", ["remote", "get-url", "origin"], { cwd: process.cwd(), env: sandboxGitEnv(), encoding: "utf8" }).trim();
    console.log(`cloning ${repoUrl} fresh...`);
    checkoutPath = cloneFresh(repoUrl);
    console.log(`cloned to ${checkoutPath}`);
  }

  const report = runDrill(checkoutPath);
  if (!report.ok) {
    console.error(`REFUSING: ${report.gap}`);
    process.exit(1);
  }

  const outDir = flag("--out-dir");
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    report.agents.forEach((a) => { if (a.message) writeFileSync(join(outDir, `first-message-${a.agent}.md`), a.message + "\n"); });
  }

  if (has("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    report.agents.forEach((agent) => {
      console.log(`\n${"=".repeat(60)}\n${agent.agent}\n${"=".repeat(60)}`);
      if (agent.gaps.length) console.log(`GAPS: ${agent.gaps.join("; ")}`);
      if (agent.message) console.log(agent.message);
    });
  }

  const anyGaps = report.agents.some((a) => a.gaps.length > 0);
  process.exit(anyGaps ? 1 : 0);
}

function cloneFresh(repoUrl: string) {
  const dir = mkdtempSync(join(tmpdir(), "a11y-reconstitution-drill-"));
  const target = join(dir, "checkout");
  execFileSync("git", ["clone", repoUrl, target], { env: sandboxGitEnv(), stdio: "pipe" });
  return target;
}

/**
 * Runs the drill against one checkout path, returning a report. Gaps are included, never thrown past: a gap that needs something only this machine has is the drill's result, not its failure.
 * @param checkoutPath the checkout to read the README, the roster and the memory index from
 */
export function runDrill(checkoutPath: string) {
  const readmePath = resolve(checkoutPath, README_REL);
  const memoryIndexPath = resolve(checkoutPath, MEMORY_INDEX_REL);

  if (!existsSync(readmePath)) {
    return { ok: false, gap: `${README_REL} does not exist at ${checkoutPath} -- the drill cannot start`, agents: [] };
  }

  const readmeSource = readFileSync(readmePath, "utf8");
  const roster = parseRoster(readmeSource);
  const messages = firstMessages(readmeSource);
  const memory = existsSync(memoryIndexPath) ? memoryEntries(readFileSync(memoryIndexPath, "utf8")) : [];
  const memorySection = composeMemorySection(memory);

  const agents = roster.map(({ agent, filePath }) => {
    const roleFileExists = existsSync(resolve(checkoutPath, filePath));
    const baseMessage = messages.get(agent);
    const gaps = [];
    if (!roleFileExists) gaps.push(`role file missing: ${filePath}`);
    if (!baseMessage) gaps.push(`no "first message" block found for \`${agent}\` in ${README_REL}`);
    return {
      agent,
      filePath,
      gaps,
      message: baseMessage ? baseMessage + memorySection : null,
    };
  });

  return { ok: true, memoryEntryCount: memory.length, agents };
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
    const match = line.match(/^\|\s*(.+?)\s*\|\s*`([^`]+)`\s*\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*(.+?)\s*\|$/);
    if (!match) continue;
    const [, role, agent, , linkPath] = match;
    if (role === "role") continue;
    rows.push({ agent, filePath: join(dirname(README_REL), linkPath) });
  }
  return rows;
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
  let workerTemplate: string | null = null;
  let workerNames: string[] = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const single = lines[lineIndex].match(/^\*\*`([^`]+)`:\*\*$/);
    const worker = lines[lineIndex].match(/^\*\*Each worker\*\* \(([^)]+)\):$/);
    if (!single && !worker) continue;

    const body = [];
    let quoteIndex = lineIndex + 1;
    while (quoteIndex < lines.length && lines[quoteIndex].startsWith("> ")) {
      body.push(lines[quoteIndex].slice(2));
      quoteIndex++;
    }
    const text = body.join("\n");

    if (single) {
      messages.set(single[1], text);
    } else if (worker) {
      workerTemplate = text;
      workerNames = [...worker[1].matchAll(/`([^`]+)`/g)].map((m2) => m2[1]);
    }
  }

  if (workerTemplate) {
    for (const name of workerNames) {
      messages.set(name, workerTemplate.replaceAll("<name>", name));
    }
  }
  return messages;
}

/**
 * Reuses MEMORY.md's own `- [Title](file) — hook` index shape rather than re-deriving it.
 * @param indexSource the text of MEMORY.md
 */
function memoryEntries(indexSource: string) {
  const entries: { title: string; hook: string; }[] = [];
  for (const line of indexSource.split("\n")) {
    const match = line.match(/^- \[([^\]]+)\]\([^)]+\) — (.+)$/);
    if (match) entries.push({ title: match[1], hook: match[2] });
  }
  return entries;
}

function composeMemorySection(entries: { title: string; hook: string; }[]) {
  if (entries.length === 0) {
    return "\n\n(No accumulated memory found at " + MEMORY_INDEX_REL + " -- a real gap, not expected.)";
  }
  const lines = entries.map((e) => `  - ${e.title} -- ${e.hook}`);
  return `\n\nBefore anything else, skim ${MEMORY_INDEX_REL} (${entries.length} entr${entries.length === 1 ? "y" : "ies"}) `
    + `for lessons already learned; do not re-derive them:\n${lines.join("\n")}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main();
}
