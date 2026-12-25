/**
 * Test support: the three git reads of `settings-uncommitted.ts`, answered from each folder's state. `settings-git.e2e.test.ts` runs one list of cases against this and git.
 */
import type { GitRead } from "./settings-uncommitted.ts";

/**
 * What git would see of a settings folder's `project.json`: committed, changed, staged, deleted, never committed (untracked or only added), ignored, in a `.git`
 * folder (inside a repository, in no work tree), or in no repository at all.
 */
export type SettingsState = "committed" | "changed" | "staged" | "deleted" | "untracked" | "added" | "ignored" | "gitdir" | "plain";

const PORCELAIN: Partial<Record<SettingsState, string>> = { changed: " M", staged: "M ", deleted: " D", untracked: "??", added: "A " };

/**
 * The stand-in over `folders`, by path. A folder it does not know is no repository.
 * @param folders each settings folder's state
 */
export function memorySettingsGit(folders: Readonly<Record<string, SettingsState>>): GitRead {
  return async (root, args) => answer(folders[root] ?? "plain", args);
}

function answer(state: SettingsState, args: readonly string[]): { status: number; stdout: string } {
  if (state === "plain") return { status: 128, stdout: "" };
  if (args.includes("rev-parse")) return { status: 0, stdout: `${state !== "gitdir"}\n` };
  if (args.includes("status")) return { status: 0, stdout: porcelain(state, args) };
  if (args.includes("ls-files")) return { status: ["untracked", "ignored"].includes(state) ? 1 : 0, stdout: "" };
  throw new Error(`the stand-in git does not answer ${args.join(" ")}`);
}

function porcelain(state: SettingsState, args: readonly string[]): string {
  const hidden = state === "untracked" && args.includes("--untracked-files=no");
  const code = hidden ? undefined : PORCELAIN[state];
  return code === undefined ? "" : `${code} .agent-org/project.json\n`;
}
