/**
 * The git of a draft (HEY-642): the tried candidate made again from its base and patch, what has moved since on the repository it goes to, and the one commit that is pushed there. The
 * checkout it is read from is never written.
 */
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";
import { git } from "../../../ticket-eval/run/task-tree.ts";
import { DAY_MS } from "../../retro-figures/record.ts";
import type { MadeCandidate } from "../candidate.types.ts";
import { CHANGEABLE } from "../patch-check.ts";
import type { Added, Remade, Target } from "./publish.types.ts";

const run = promisify(execFile);
/** What to do about a stale base: the ledger does not let the same passage be tried on its problem twice. */
const REMAKE = "a patch is tried once on a problem, so propose the passage in other words";

/** A base older than this is stale. */
export const BASE_AGE_MS = 14 * DAY_MS;
const COMMIT_MESSAGE = "fix(brief): add one passage against a repeated problem";

/** The `origin` of the checkout `source`, and the default branch there. THROWS when it has none. */
export function originOf(source: string): Pick<Target, "url" | "branch"> {
  const url = git(["remote", "get-url", "origin"], source).trim();
  const branch = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(git(["ls-remote", "--symref", url, "HEAD"], source))?.[1];
  if (branch === undefined) throw new Error(`not published: the origin of ${source} names no default branch`);
  return { url, branch };
}

/** THROWS when the `base` of the candidate in `clone` is not on the default `branch` at `url`, is more than 14 days older than `now`, or the brief has changed there since. */
export function refuseStale({ clone, base }: MadeCandidate, { url, branch }: Target, now: number): void {
  git(["fetch", "--quiet", "--no-tags", url, `+refs/heads/${branch}:refs/remotes/origin/${branch}`], clone);
  const tip = `refs/remotes/origin/${branch}`;
  if (git(["merge-base", base, tip], clone).trim() !== base) throw new Error(`not published: the base ${base} is not on ${branch}, so a draft would carry other commits`);
  const age = now - Number(git(["show", "--no-patch", "--format=%ct", base], clone).trim()) * 1000;
  if (age > BASE_AGE_MS) throw new Error(`not published: a stale base, ${base} is over 14 days old: ${REMAKE}`);
  if (git(["diff", "--name-only", base, tip, "--", CHANGEABLE[0]], clone) !== "") throw new Error(`not published: a stale base, ${CHANGEABLE[0]} has changed on ${branch} since ${base}: ${REMAKE}`);
}

/** The branches at `url` that start with `prefix`, by their names, asked from the checkout `source`. */
export const branchesOf = ({ url, source }: Pick<Target, "url" | "source">, prefix: string): string[] => {
  const listed = git(["ls-remote", "--heads", url, `refs/heads/${prefix}*`], source);
  return listed.matchAll(/\trefs\/heads\/(\S+)$/gm).map(([, name]) => name).toArray();
};

/** Commits the `candidate` in `clone` with the `added` files on its `base`, as the person whose checkout `source` is. */
export async function commitDraft({ made: { clone, base, candidate }, target: { source } }: Remade, added: readonly Added[]): Promise<void> {
  git(["checkout", "--quiet", "--detach", candidate], clone);
  git(["reset", "--quiet", "--soft", base], clone);
  for (const file of added) stage(clone, file);
  const identity = ["user.name", "user.email"].flatMap((key) => ["-c", `${key}=${configured(source, key)}`]);
  await run("git", [...identity, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "commit", "--quiet", "--message", COMMIT_MESSAGE], { cwd: clone, env: sandboxGitEnvironment() });
}

/** Writes the file of `path` and `text` into `clone` and stages it. */
function stage(clone: string, { path, text }: Added): void {
  mkdirSync(dirname(join(clone, path)), { recursive: true });
  writeFileSync(join(clone, path), text);
  git(["add", "--force", "--", path], clone);
}

function configured(source: string, key: string): string {
  try {
    return git(["config", "--get", key], source).trim();
  } catch (error) {
    throw new Error(`not published: git has no ${key} for ${source}, so the commit has no author`, { cause: error });
  }
}

/**
 * Pushes the commit in `clone` to the branch `head` at `url`, which is left as it is when it already holds the same files on the same `base`. THROWS when it holds others. `source` is the checkout
 * the branch is asked from.
 */
export function pushDraft({ made: { clone, base }, target: { url, source }, head }: Remade): void {
  if (branchesOf({ url, source }, head).includes(head)) return refuseOther({ clone, base }, url, head);
  git(["push", "--quiet", url, `HEAD:refs/heads/${head}`], clone);
}

/** THROWS unless the branch `head` at `url` holds what `clone` does, on `base`. */
function refuseOther({ clone, base }: Pick<MadeCandidate, "clone" | "base">, url: string, head: string): void {
  git(["fetch", "--quiet", "--no-tags", url, `refs/heads/${head}`], clone);
  const read = (revision: string): string => git(["rev-parse", revision], clone).trim();
  if (read("FETCH_HEAD^{tree}") !== read("HEAD^{tree}") || read("FETCH_HEAD^") !== base) throw new Error(`not published: the branch ${head} is there already with other content`);
}
