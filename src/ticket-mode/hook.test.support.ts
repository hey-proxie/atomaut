/**
 * Split out of `src/ticket-mode/hook.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: ATTACH, CREATE, FAKE_READS, GRANTED, HOME_BIN, LIVE_SHELL, PLANNED, PLAN_WITH, PROTECTED, PULL_A, PULL_B, SLACK, UPLOAD, bash, commandWrites, gateBash, gateCall, planningRun, review, reviewDir, reviewedDir, stopsOn, toolWrites, transcriptIn, withConnectors, withDeny, writeOutcomeAgain, writeWorkingOutcome.
 */
// @ts-check

import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { MAX_STOP_REFUSALS, main, stopVerdict, toolVerdict } from "./hook.ts";
import {
  FINDINGS_GIVEN_FILE, PROTECTED_FILE, defaultBinDir, protectedPaths,
} from "./worker-files.ts";

export const bash = (command: string) => toolVerdict("Bash", { command }).code;

export const FAKE_READS = [/^mcp__fake__(get|list|search|extract)_/];

export /** A pre-tool-use call for `tool` in a ticket dir holding `connectors` as its copy of the machine's allowed connectors. */
function withConnectors(connectors: string, tool: string) {
  const dir = tmpDir("ticket-hook-connectors-");
  writeFileSync(join(dir, "connectors.json"), connectors);
  return main(JSON.stringify({ tool_name: tool, tool_input: {} }), ["pre-tool-use", dir]);
}

export /** A pre-tool-use call for `command` in a ticket dir holding `deny` as its copy of the machine's refusals. */
function withDeny(deny: string, command: string) {
  const dir = tmpDir("ticket-hook-deny-");
  writeFileSync(join(dir, "deny.json"), deny);
  // The pool writes the protected list beside every run's outcome file, so a run's directory always has one.
  writeFileSync(join(dir, PROTECTED_FILE), JSON.stringify(protectedPaths(defaultBinDir(homedir()))));
  return main(JSON.stringify({ tool_name: "Bash", tool_input: { command } }), ["pre-tool-use", dir]);
}

export /** The verdicts of stopping on an outcome file that holds `text`, up to the count's limit and one stop past it (A11-118). */
function stopsOn(text: string) {
  const dir = tmpDir("ticket-hook-stuck-");
  writeFileSync(join(dir, "outcome.json"), text);
  return Array.from({ length: MAX_STOP_REFUSALS + 1 }, () => stopVerdict(dir));
}

export /** The pre-tool-use verdict for one tool call in `dir`. */
const gateCall = (dir: string, toolName: string, input: Record<string, unknown>) => main(JSON.stringify({ tool_name: toolName, tool_input: input }), ["pre-tool-use", dir]);

export const gateBash = (dir: string, command: string) => gateCall(dir, "Bash", { command });

export const review = (dir: string, skill = "a11ign:clean-code-review") => gateCall(dir, "Skill", { skill });

export /** A ticket dir whose configured review has already run, so the gate sees a reviewed tree. */
function reviewedDir(): string {
  const dir = reviewDir();
  review(dir);
  return dir;
}

export /** A ticket dir whose copy of `tickets.prReview` names `skill`, as the pool writes it beside the outcome file. */
function reviewDir(skill = "a11ign:clean-code-review"): string {
  const dir = tmpDir("ticket-hook-pr-review-");
  writeFileSync(join(dir, "pr-review.json"), `${JSON.stringify(skill)}\n`);
  return dir;
}

export const SLACK = /^mcp__plugin_slack_slack__slack_send_message$/;

export /** A transcript that starts a background shell and does not end it: the live work that wakes a worker whose `working` is let through (A11-85). */
const LIVE_SHELL = [
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "pnpm fleet:patch", run_in_background: true } }] } }),
  JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "Command running in background with ID: bjag9qo4g. Output is being written to: /tmp/x." }] } }),
].join("\n");

export /** A session's transcript at a path in `dir`, holding `text`. */
function transcriptIn(dir: string, text: string): string {
  const path = join(dir, "transcript.jsonl");
  writeFileSync(path, `${text}\n`);
  return path;
}

export /** Writes a `working` outcome in `dir`, dated before any stop, and returns its path. */
function writeWorkingOutcome(dir: string, reason: string): string {
  const outcome = join(dir, "outcome.json");
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason }));
  utimesSync(outcome, 1000, 1000);
  return outcome;
}

export // A11-84: THE HOST'S OWN PROGRAMS. A worker may not write the routing `gh` or the launcher `atomaut` in the host's bin directory, by a file tool or a command,
// and may not run the commands that install them. The reading is the pool's copy, `protected-paths.json`, beside the outcome file.
const HOME_BIN = join(homedir(), ".local", "bin");

export const PROTECTED = [`${HOME_BIN}/gh`, `${HOME_BIN}/atomaut`];

export const toolWrites = (file_path: string, tool = "Write") => toolVerdict(tool, { file_path }, { hostPrograms: PROTECTED }).code;

export const commandWrites = (command: string) => toolVerdict("Bash", { command }, { hostPrograms: PROTECTED }).code;

export const CREATE = "mcp__fake__create_ticket";

export const UPLOAD = "mcp__fake__prepare_upload";

export const ATTACH = "mcp__fake__attach_upload";

export const GRANTED: { writer: boolean; grants: string[]; created: string[] | null } = { writer: true, grants: [CREATE, UPLOAD, ATTACH], created: ["A11-140"] };

export const PULL_A = "https://github.com/a11ign/agent-org/pull/1841";

export const PULL_B = "https://github.com/a11ign/agent-org/pull/1843";

export const PLAN_WITH = (...urls: string[]): string => `# Plan\n\n${urls.length === 0 ? "" : `## What the blockers found\n\n${urls.map((url) => `- ${url}: it applies here.`).join("\n")}\n\n`}## Paths\n\n- \`atomaut:src/a.ts\`\n`;

export /** A planning run's ticket dir: its outcome, the list its brief gave, and each ticket's plan folder holding `plans[key]` (file name to text). */
function planningRun(outcome: object, given: readonly { key: string; urls: readonly string[] }[], plans: Record<string, Record<string, string>>) {
  const dir = tmpDir("ticket-hook-findings-");
  writeFileSync(join(dir, "outcome.json"), JSON.stringify(outcome));
  const rows = given.map(({ key, urls }) => ({ key, planDir: join(dir, "plan", key), urls }));
  writeFileSync(join(dir, FINDINGS_GIVEN_FILE), JSON.stringify(rows));
  for (const { key, planDir } of rows) {
    mkdirSync(planDir, { recursive: true });
    for (const [name, text] of Object.entries(plans[key] ?? {})) writeFileSync(join(planDir, name), text);
  }
  return { dir, planDir: (key: string) => join(dir, "plan", key) };
}

export const PLANNED = { kind: "planned" };

export /** The planner writing its outcome again after a retry, as the refusal tells it to: a file newer than the stale mark the retry left. */
function writeOutcomeAgain(dir: string): void {
  const later = Date.now() / 1000 + 5;
  writeFileSync(join(dir, "outcome.json"), JSON.stringify(PLANNED));
  utimesSync(join(dir, "outcome.json"), later, later);
}
