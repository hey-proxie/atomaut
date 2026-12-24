/**
 * Test support: a real repository with a chosen history, built by ONE `git fast-import` however many commits and tags it holds.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";

/** A commit on `refs/heads/main`: its parents are the marks (1-based positions in the list) of earlier commits, the one before it when not named. */
export type FixtureCommit = { parents?: number[]; tag?: "lightweight" | "annotated" };

const WHO = "t <t@example.invalid> 1700000000 +0000";
const data = (text: string): string => `data ${Buffer.byteLength(text)}\n${text}\n`;

/**
 * The repository made at `dir`, each commit with an empty tree and each tag named `v<its index>`; returns the commits' shas in the order given.
 * @param dir where the repository is made
 * @param commits the history, parents first
 */
export function buildHistory(dir: string, commits: readonly FixtureCommit[]): string[] {
  const env = sandboxGitEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" });
  execFileSync("git", ["init", "-q", "--initial-branch=main", dir], { env, cwd: dirname(dir) });
  const marks = `${dir}/.git/fixture-marks`;
  const input = commits.map((commit, index) => `${commitText(commit, index)}${tagText(commit, index)}`).join("");
  execFileSync("git", ["-C", dir, "fast-import", "--quiet", `--export-marks=${marks}`], { env, input });
  return shasOfMarks(readFileSync(marks, "utf8"), commits.length);
}

function commitText({ parents }: FixtureCommit, index: number): string {
  const [first, ...merged] = parents ?? (index === 0 ? [] : [index]);
  const from = first === undefined ? "" : `from :${first}\n`;
  const merges = merged.map((mark) => `merge :${mark}\n`).join("");
  return `commit refs/heads/main\nmark :${index + 1}\ncommitter ${WHO}\n${data(`c${index}`)}${from}${merges}\n`;
}

function tagText({ tag }: FixtureCommit, index: number): string {
  if (tag === undefined) return "";
  if (tag === "lightweight") return `reset refs/tags/v${index}\nfrom :${index + 1}\n\n`;
  return `tag v${index}\nfrom :${index + 1}\ntagger ${WHO}\n${data(`v${index}`)}`;
}

function shasOfMarks(text: string, commits: number): string[] {
  const shas = new Map(text.split("\n").filter(Boolean).map((line) => line.slice(1).split(" ") as [string, string]));
  return Array.from({ length: commits }, (_, index) => shas.get(String(index + 1)) as string);
}
