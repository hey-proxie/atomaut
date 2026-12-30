/**
 * Test support: the three git reads of `settings-uncommitted.ts`, answered from each folder's state. `settings-git.e2e.test.ts` runs one list of cases against this and git.
 */
import type { GitRead } from "./doctor/settings-uncommitted.types.ts";
import type { SettingsState, StubGitAnswer } from "./settings-git-memory.test.support.types.ts";

const PORCELAIN: Partial<Record<SettingsState, string>> = { changed: " M", staged: "M ", deleted: " D", untracked: "??", added: "A " };

/**
 * The stand-in over `folders`, by path. A folder it does not know is no repository.
 * @param folders each settings folder's state
 */
export function memorySettingsGit(folders: Readonly<Record<string, SettingsState>>): GitRead {
  return async (root, arguments_) => answer(folders[root] ?? "plain", arguments_);
}

function answer(state: SettingsState, arguments_: readonly string[]): StubGitAnswer {
  if (state === "plain") return { status: 128, stdout: "" };
  if (arguments_.includes("rev-parse")) return { status: 0, stdout: `${state !== "gitdir"}\n` };
  if (arguments_.includes("status")) return { status: 0, stdout: porcelain(state, arguments_) };
  if (arguments_.includes("ls-files")) return { status: ["untracked", "ignored"].includes(state) ? 1 : 0, stdout: "" };
  throw new Error(`the stand-in git does not answer ${arguments_.join(" ")}`);
}

function porcelain(state: SettingsState, arguments_: readonly string[]): string {
  const isHidden = state === "untracked" && arguments_.includes("--untracked-files=no");
  const code = isHidden ? undefined : PORCELAIN[state];
  return code === undefined ? "" : `${code} .agent-org/project.json\n`;
}
