/**
 * How the gate starts a reviewer on Claude Code (HEY-397): its arguments, its pane's environment and what must hold before it starts. The program runs outside a sandbox, as Codex's does, and each of its
 * shell commands runs in one (`claude-reviewer-shell.sh`, ADR 0031). It has no edit tool, hook, plugin, MCP server or memory.
 *
 * @module
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { firstLine } from "../../agents/herdr-agents.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { realExecAsync } from "../../plugins/real-seams.ts";
import { defaultTrustDirs } from "../run-environment/claude-trust.ts";

/** A wrong approval merges bad code, and these reviews are few. */
export const CLAUDE_REVIEWER_EFFORT = "high";

/** The script every shell command of a Claude reviewer runs through. */
export const CLAUDE_REVIEWER_SHELL = fileURLToPath(new URL("./claude-reviewer-shell.sh", import.meta.url));

/** How long the check of the sandbox and each git question may take. */
const PREPARE_MS = 30_000;

/** A `bwrap` that does what the shell script asks of it, and runs nothing. */
const SANDBOX_PROBE = ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-pid", "true"];

/**
 * The arguments `claude` is started with for a review.
 * @param reviewer the reviewer to start
 * @param reviewer.model the model it runs
 * @param reviewer.hidden the tickets' state folder, which it may not read
 */
export function claudeReviewerArgs({ model, hidden }: { model: string; hidden?: string }): string[] {
  return ["--model", model, "--effort", CLAUDE_REVIEWER_EFFORT, "--setting-sources", "", "--strict-mcp-config", "--tools", "Bash,Read,Grep,Glob",
    "--dangerously-skip-permissions", "--settings", settingsOf(hidden)];
}

/**
 * The settings a Claude reviewer is given in place of every settings file: no auto memory, no warning about bypassed permissions, which nobody would answer, and no read of the engines' folders
 * or of the tickets' state folder.
 * @param hidden the tickets' state folder, when the board names it
 */
function settingsOf(hidden: string | undefined): string {
  const deny = ["Read(~/.claude/**)", "Read(~/.claude.json)", "Read(~/.codex/**)", ...(hidden === undefined ? [] : [`Read(/${resolve(hidden)}/**)`])];
  return JSON.stringify({ autoMemoryEnabled: false, skipDangerousModePermissionPrompt: true, permissions: { deny } });
}

/**
 * What the pane of a Claude reviewer adds to a reviewer's environment: the script its shell commands run through, and what that script reads.
 * @param reviewer the reviewer to start
 * @param reviewer.checkout the review checkout, which its commands may write
 * @param reviewer.hidden the tickets' state folder, which its commands may not read
 */
export const claudeReviewerEnvironment = ({ checkout, hidden }: { checkout: string; hidden?: string }): Record<string, string> => ({
  CLAUDE_CODE_SHELL_PREFIX: CLAUDE_REVIEWER_SHELL, ATOMAUT_REVIEW_CHECKOUT: checkout, ...(hidden === undefined ? {} : { ATOMAUT_REVIEW_HIDDEN: hidden }),
});

/** What {@link prepareClaudeReviewer} runs through, each defaulting to the real one. */
export type PrepareSeams = Readonly<{ exec?: typeof realExecAsync; trust?: (dirs: readonly string[]) => void }>;

/**
 * Checks that the sandbox works and has Claude Code trust the checkout and its clone, before a Claude reviewer starts in `checkout`: null, or why none does. A test process writes no trust.
 * @param checkout the review checkout
 * @param seams what it runs through
 * @param seams.exec runs `bwrap` and `git`
 * @param seams.trust has Claude Code trust folders
 */
export async function prepareClaudeReviewer(checkout: string, { exec = realExecAsync, trust = defaultTrustDirs(process.env, []) }: PrepareSeams = {}): Promise<string | null> {
  const sandbox = await exec("bwrap", SANDBOX_PROBE, { timeoutMs: PREPARE_MS });
  if (sandbox.status !== 0) return `bwrap cannot make a sandbox on this host (${firstLine(sandbox.stderr || sandbox.spawnError || "it did not run")}), so no Claude reviewer starts`;
  const common = await exec("git", ["-C", checkout, "rev-parse", "--path-format=absolute", "--git-common-dir"], { timeoutMs: PREPARE_MS, withoutEnv: gitVariables() });
  if (common.status !== 0) return `the clone of ${checkout} could not be found (${firstLine(common.stderr)})`;
  return trustRefusal(checkout, () => trust([checkout, dirname(common.stdout.trim())]));
}

/** The `GIT_*` variables of this process, which would point a git call at another repository. */
function gitVariables(): string[] {
  const scrubbed = sandboxGitEnv();
  return Object.keys(process.env).filter((name) => !(name in scrubbed));
}

/** Runs `write`, which has Claude Code trust `checkout`: null, or why it could not. */
function trustRefusal(checkout: string, write: () => void): string | null {
  try {
    write();
    return null;
  } catch (err) {
    return `Claude Code could not be told to trust ${checkout}: ${firstLine(err)}`;
  }
}
