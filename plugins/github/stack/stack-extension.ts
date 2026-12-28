/** PURE over the runner it is handed: this file spawns nothing. */
import { isAbsolute, join } from "node:path";

import type { Account, AsyncProgramRunner, ExtensionVersion, Program, ProgramRunner, StackExtension, StacksReading, WorkersCarrying } from "./stack-extension.types.ts";

export const STACK_EXTENSION = "github/gh-stack";

/**
 * The account the workers act as: the `gh` folder inside the code host block's `gh.workers` folder, else the one this environment names, else none (the person's own `gh`). `gh` is
 * the block's `gh` setting, whatever the host file holds there.
 * @param gh the code host block's `gh` setting
 * @param environment the environment the process runs in
 */
export function workerAccount(gh: unknown, environment: Readonly<Record<string, string | undefined>>): Account {
  const workers = typeof gh === "object" && gh !== null ? (gh as WorkersCarrying).workers : undefined;
  const fromHost = typeof workers === "string" && isAbsolute(workers) ? join(workers, "gh") : null;
  const directory = fromHost ?? (environment.GH_CONFIG_DIR || null);
  return directory === null ? {} : { GH_CONFIG_DIR: directory };
}

/**
 * Whether the code host block requires the stacking extension: true unless its `stack` setting says false.
 * @param settings the code host block's settings
 */
export const isStackRequired = (settings: Readonly<Record<string, unknown>>): boolean => settings.stack !== false;

/**
 * The command that installs the extension for `account`, the one to paste when it is missing. The extension lives in the OS user's data directory, not the account's config directory, so an install made as one account is found by every account's stacking command.
 * @param account the account the command installs for
 */
export const installCommand = (account: Account): string => (account.GH_CONFIG_DIR === undefined
  ? `gh extension install ${STACK_EXTENSION}`
  : `GH_CONFIG_DIR=${account.GH_CONFIG_DIR} gh extension install ${STACK_EXTENSION}`);

const firstLine = (result: Program) => (result.stderr || result.stdout).trim().split("\n", 1)[0] || `exit ${result.status}`;

/**
 * Installs the extension when its listing does not name it, and says what it found. A listed extension costs one listing and nothing else. Never throws: a failure
 * is the reason it gives, and the caller says it.
 * @param run runs `gh` with the arguments and answers what it printed
 */
export function ensureStackExtension(run: ProgramRunner): StackExtension {
  const listed = run(["extension", "list"]);
  if (listed.status !== 0) return { state: "failed", reason: `the extension list failed: ${firstLine(listed)}` };
  const present = stackExtensionIn(listed.stdout);
  if (present !== null) return { state: "present", version: present.version };
  return installStackExtension(run);
}

function installStackExtension(run: ProgramRunner): StackExtension {
  const installed = run(["extension", "install", STACK_EXTENSION]);
  if (installed.status !== 0) return { state: "failed", reason: firstLine(installed) };
  const after = run(["extension", "list"]);
  const found = after.status === 0 ? stackExtensionIn(after.stdout) : null;
  return found === null
    ? { state: "failed", reason: `the install succeeded, but the extension list does not show ${STACK_EXTENSION}` }
    : { state: "installed", version: found.version };
}

/**
 * The extension's version when `listing` (the output of `gh extension list`) names it, or null. A row's command is made of words of its own, so the repository is found as a word and the version is the word after it. PURE.
 * @param listing the output of `gh extension list`
 */
export function stackExtensionIn(listing: string): ExtensionVersion | null {
  for (const line of listing.split("\n")) {
    const found = extensionVersionIn(line);
    if (found !== null) return found;
  }
  return null;
}

/**
 * The extension's version when the `line` of the listing names it, or null.
 * @param line one row of the listing
 */
function extensionVersionIn(line: string): ExtensionVersion | null {
  const words = line.trim().split(/\s+/);
  const at = words.indexOf(STACK_EXTENSION);
  return at === -1 ? null : { version: words[at + 1] ?? "" };
}

/**
 * GitHub's answer for `repository`, read through `run`.
 * @param run runs `gh` with the arguments and resolves with what it printed
 * @param repository the repository, as owner/name
 */
export async function stacksOf(run: AsyncProgramRunner, repository: string): Promise<StacksReading> {
  const answer = await run(["api", `repos/${repository}/stacks`]);
  if (answer.status === 0) return { kind: "enabled" };
  return /HTTP 404/.test(answer.stderr) ? { kind: "refused" } : { kind: "unknown", reason: firstLine(answer) };
}

/**
 * The `owner/repo` a GitHub remote address names, for an https or an ssh address; null for any other. PURE.
 * @param remote the remote address, as git prints it
 */
export function githubRepositoryOf(remote: string): string | null {
  const match = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(remote.trim());
  return match === null ? null : `${match[1]}/${match[2]}`;
}
