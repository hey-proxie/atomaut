/**
 * What git would see of a settings folder's `project.json`: committed, changed, staged, deleted, never committed (untracked or only added), ignored, in a `.git`
 * folder (inside a repository, in no work tree), or in no repository at all.
 */
export type SettingsState = "committed" | "changed" | "staged" | "deleted" | "untracked" | "added" | "ignored" | "gitdir" | "plain";

/** What the stand-in git answers: its exit status and output. */
export type StubGitAnswer = { status: number; stdout: string };
