/**
 * The git credential helper and the user identity of the global gitconfig: the helper must be the routing wrapper, and a person's identity is a note, never a failure.
 */
import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { binDirectory } from "../shipped-unit-texts-and-declarations.ts";
import type { CredentialHelperDependencies, DivergedHelperInput, GitExitFailure, HelperFindingsInput } from "./git-identity-notes.types.ts";
import type { Finding } from "./index.types.ts";

/** `git config --global`'s file: where the credential helper and a person's `user.*` would be set. */
export const GLOBAL_GITCONFIG = `${process.env.HOME ?? ""}/.gitconfig`;

/**
 * The helper a push to github.com must use: the wrapper, so the push is routed like every other call.
 * @param scriptDirectory the folder the wrapper is installed in
 */
const wrapperHelper = (scriptDirectory: string) => `!${scriptDirectory}/gh auth git-credential`;

/**
 * THE SECOND DOOR. `git push` does not run `gh` as the caller types it: it runs whatever
 * `credential.https://github.com.helper` names, and this host's said `!/usr/bin/gh auth git-credential` --
 * the real binary, no wrapper -- so every push by every agent authenticated as the chairman whenever
 * `GH_CONFIG_DIR` was unset (measured: `username=DanBeckDev` with it unset, `a11ign-ai-workers` with it set).
 *
 * THE EFFECTIVE LIST, NOT THE FILE'S LINES. git treats an empty `helper =` as "forget every helper so far",
 * so the helpers that run are those AFTER the last empty value -- and they must be EXACTLY the wrapper, since
 * a second helper (`cache`, `store`) could answer with a credential the wrapper would never have chosen.
 * READS THE GLOBAL FILE ONLY: a repository's own `.git/config` or `/etc/gitconfig` can still add a helper,
 * and this cannot see them.
 * @param [dependencies]
 * @param dependencies.scriptDir the string
 * @param dependencies.gitConfigPath the string
 * @param dependencies.gitConfig the gitConfig
 * @param dependencies.host the HostConfig
 * @returns
 */
export function credentialHelperDrift(dependencies: CredentialHelperDependencies = {}): Finding[] {
  const { scriptDir: scriptDirectory = binDirectory(dependencies), gitConfigPath = GLOBAL_GITCONFIG, gitConfig = defaultGitConfig } = dependencies;
  const values = gitConfig(gitConfigPath, "credential.https://github.com.helper");
  return helperFindings({ values, scriptDirectory, gitConfigPath });
}

function helperFindings({ values, scriptDirectory, gitConfigPath }: HelperFindingsInput): Finding[] {
  const remedy = helperRemedy(scriptDirectory);
  if (values === null) {
    return [{ unit: gitConfigPath, problem: "UNREADABLE", manualFix: true,
      detail: `git could not read it, so which account \`git push\` authenticates as is UNKNOWN rather than wrong. ${remedy}` }];
  }
  const effective = values.slice(values.lastIndexOf("") + 1);
  if (effective.length === 1 && effective[0] === wrapperHelper(scriptDirectory)) return [];
  return [divergedHelperFinding({ gitConfigPath, effective, scriptDirectory, remedy })];
}

function helperRemedy(scriptDirectory: string): string {
  return `The helper must be exactly \`${wrapperHelper(scriptDirectory)}\`; \`git config --global --unset-all `
    + `credential.https://github.com.helper\` and then add that one. This is NOT fixed by \`host:install\`, `
    + "which owns no line of a person's dotfile.";
}

function divergedHelperFinding({ gitConfigPath, effective, scriptDirectory, remedy }: DivergedHelperInput): Finding {
  return { unit: gitConfigPath, problem: "DIVERGED", manualFix: true, repair: { item: "access", says: `set the github.com credential helper to exactly \`${wrapperHelper(scriptDirectory)}\`` },
    detail: `the github.com credential helper is ${effective.length === 0 ? "unset" : effective.map((h) => `\`${h}\``).join(" then ")}, `
      + "so `git push` may authenticate as an account the `gh` wrapper would not have chosen -- the chairman's, "
      + `when the real binary is named and \`GH_CONFIG_DIR\` is unset (#1950). ${remedy}` };
}

/**
 * `git config --file <path> --get-all <key>`, or `null` when git could not read it. Exit 1 is git's "no such
 * key", which is an answer (an empty list) and not a failure. Only the newline after the last value is dropped: an empty value is a real line and must survive.
 * @param path the git config file to read
 * @param key the key whose values are read, all of them
 */
export function defaultGitConfig(path: string, key: string): string[] | null {
  try {
    return execFileSync("git", ["config", "--file", path, "--get-all", key], { encoding: "utf8", env: sandboxGitEnvironment() })
      .split("\n").slice(0, -1);
  } catch (error) {
    return (error as GitExitFailure).status === 1 ? [] : null;
  }
}

/** An identity that is a machine's: a GitHub App (`[bot]`) or the workers account. Everything else is a person. */
const MACHINE_IDENTITY = /\[bot\]|ai-workers/i;

/**
 * THE GLOBAL `user.name` / `user.email`, reported and NEVER a failure (#2332 point 3). A repository's own
 * `.git/config` overrides them (this one sets `github-actions[bot]`), so commits HERE are not authored as
 * the chairman -- but any repository, or worktree of one, without the override is. Not a failure because the
 * remedy is a choice about a person's dotfile that `host:install` must not make.
 * @param [options]
 * @param options.gitConfigPath the string
 * @param options.gitConfig the gitConfig
 * @returns
 */
export function hostIdentityNotes({ gitConfigPath = GLOBAL_GITCONFIG, gitConfig = defaultGitConfig }: { gitConfigPath?: string; gitConfig?: typeof defaultGitConfig; } = {}): Finding[] {
  const set = ["user.name", "user.email"]
    .map((key) => ({ key, value: (gitConfig(gitConfigPath, key) ?? []).at(-1) }))
    .filter(({ value }) => value !== undefined && value !== "" && !MACHINE_IDENTITY.test(value))
    .map(({ key, value }) => `${key} = ${value}`);
  if (set.length === 0) return [];
  return [{ unit: gitConfigPath, problem: "GLOBAL GIT IDENTITY IS A PERSON'S",
    detail: `${set.join(", ")}. A commit in any repository WITHOUT its own \`user.*\` override is authored as `
      + "them. Not a failure, and `host:install` will not change it: set an identity in each repository, or "
      + "unset the global one." }];
}
