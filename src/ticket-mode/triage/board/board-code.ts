// @ts-check
/**
 * The code a run of the board reads (HEY-675): each clone at its remote's default branch, fetched first, and the pull requests that branch merged in the last 30 days, read from its own history. The git calls never
 * hold the board's thread. A clone that gives neither a remote nor a default branch is left out, and said.
 */
import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import { DEFAULT_BRANCH_REFS } from "../../generated-files/read.ts";
import type { MergedPull, Repository } from "../triage.types.ts";
import type { BoardCode, CloneAsk, CloneRead, Git } from "./board-code.types.ts";

/** How far back the merged pull requests are listed. */
export const MERGED_DAYS = 30;

const MERGE_SUBJECT = /^Merge pull request #(\d+) /;
const SQUASH_SUBJECT = /^(.*) \(#(\d+)\)$/;

/** What `--format` ends a commit with, and what it parts its three fields by. */
const COMMIT_END = "\u{1}";
const FIELD_END = "\0";

/**
 * The repositories of `clones` as the run reads them.
 * @param git runs git in a clone
 * @param clones the board's clones, by name
 * @param now the time (ms)
 */
export async function boardCode(git: Git, clones: Readonly<Record<string, string>>, now: number): Promise<BoardCode> {
  const since = new Date(now - MERGED_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const reads: CloneRead[] = [];
  for (const [name, clone] of Object.entries(clones)) reads.push(await readClone(git, { name, clone, since }));
  const found = new Map(reads.flatMap((read) => (read.repository === undefined ? [] : [[read.repository.slug, read] as const])));
  return {
    repositories: found.values().map((read) => read.repository as Repository).toArray(),
    merged: found.values().flatMap((read) => read.merged ?? []).toArray(),
    failures: reads.flatMap(({ failure }) => failure ?? []),
  };
}

async function readClone(git: Git, { name, clone, since }: CloneAsk): Promise<CloneRead> {
  const fetched = await attemptAsync(() => git(clone, ["fetch", "--quiet", "origin"]));
  const read = await attemptAsync(async () => {
    const repository = await repositoryOf(git, clone);
    return { repository, merged: await mergedOf(git, repository, since) };
  });
  if (!read.ok) return { failure: `${name}: its code could not be read: ${messageOf(read.error)}` };
  return { ...read.value, ...(!fetched.ok && { failure: `${name}: not fetched, so its code may be old: ${messageOf(fetched.error)}` }) };
}

/** The `owner/name` of `clone`, from its remote as `git` names it, and the commit of the remote's default branch. */
async function repositoryOf(git: Git, clone: string): Promise<Repository> {
  const url = await git(clone, ["remote", "get-url", "origin"]);
  const slug = url.trim().replace(/\.git$/, "").split(/[/:]/).slice(-2).join("/");
  return { slug, clone, commit: await commitOf(git, clone) };
}

async function commitOf(git: Git, clone: string): Promise<string> {
  for (const ref of DEFAULT_BRANCH_REFS) {
    const found = await attemptAsync(() => git(clone, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]));
    if (found.ok && found.value.trim() !== "") return found.value.trim();
  }
  throw new Error(`no default branch: none of ${DEFAULT_BRANCH_REFS.join(", ")}`);
}

async function mergedOf(git: Git, { slug, clone, commit }: Repository, since: string): Promise<MergedPull[]> {
  const log = await git(clone, ["log", "--first-parent", `--since=${since}`, "--format=%cI%x00%s%x00%b%x01", commit]);
  return mergedIn(log, slug);
}

/**
 * The pull requests a first-parent log of `repository` names, as merge commits or squashed ones. PURE.
 * @param log each commit as `time NUL subject NUL body SOH`
 * @param repository its `owner/name`
 */
export function mergedIn(log: string, repository: string): MergedPull[] {
  return log.split(COMMIT_END).flatMap((entry) => {
    const [mergedAt = "", subject = "", body = ""] = entry.trim().split(FIELD_END, 3);
    const merge = MERGE_SUBJECT.exec(subject);
    if (merge !== null) return { repository, number: Number(merge[1]), title: body.trim().split("\n", 1)[0] || subject, mergedAt };
    const squashed = SQUASH_SUBJECT.exec(subject);
    return squashed === null ? [] : { repository, number: Number(squashed[2]), title: squashed[1] ?? "", mergedAt };
  });
}
