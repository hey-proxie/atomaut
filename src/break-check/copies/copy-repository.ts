/**
 * The repository of a copy (HEY-621). Tests ask git for more than the tree: what a change added since its base, for one. So the copy's one commit, made of the files as they are, has the checkout's
 * `HEAD` as its parent, and `origin/main` is the checkout's. The history is borrowed through git's alternates file, never copied, and git writes no object into the checkout.
 * The repository is laid out here rather than by `git init`, so that a copy starts three programs: one reads the checkout, two make the commit.
 */
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { gitIn } from "../git.ts";
import type { History } from "./copy-repository.types.ts";

const COPY_GIT_SETTINGS = ["user.name=break-check", "user.email=break-check@localhost.invalid", "commit.gpgsign=false", "core.hooksPath=/dev/null", "maintenance.auto=false", "gc.auto=0"];
/** The branch of the copy's one commit. */
const COPY_BRANCH = "refs/heads/main";
const BASE_REF = "refs/remotes/origin/main";
/** `BASE_REF` as a pattern: without a wildcard git would match only what is under the name. */
const BASE_PATTERN = "refs/remotes/origin/mai[n]";

const alternatesOf = (directory: string): string => join(directory, ".git", "objects", "info", "alternates");

/** The directory of objects the repository of the copy at `copy` borrows: what a run of the copy's tests has to read. */
export const borrowedObjectsOf = async (copy: string): Promise<string> => {
  const listed = await readFile(alternatesOf(copy), "utf8");
  return listed.replace(/\n$/, "");
};

/** Make a repository of the files of `directory`, a copy of the checkout at `root`. */
export async function makeRepository(root: string, directory: string): Promise<void> {
  const settings = COPY_GIT_SETTINGS.flatMap((setting) => ["-c", setting]);
  await layRepository(directory, await historyOf(root));
  await gitIn(directory, [...settings, "add", "--all", "--force"]);
  await gitIn(directory, [...settings, "commit", "--quiet", "--no-verify", "--allow-empty", "--message=the copy break-check breaks"]);
}

/**
 * The `History` of the checkout at `root`, asked once. A ref that is not there prints nothing, so `origin/main` is asked as a pattern, which may match nothing, and `HEAD` after `--not`, which
 * marks its commit with a `^`. `HEAD` comes last: where there is no commit yet, git reads it and all after it as file names.
 */
async function historyOf(root: string): Promise<History> {
  const printed = await gitIn(root, ["rev-parse", "--path-format=absolute", "--show-object-format", "--git-path", "objects", "--git-path", "shallow", "--revs-only", `--glob=${BASE_PATTERN}`, "--not", "HEAD"]);
  const [format, objects, shallow, ...commits] = printed.split("\n").filter(Boolean);
  const head = commits.find((commit) => commit.startsWith("^"))?.slice(1) ?? null;
  return { format, objects, shallow, head, base: commits.find((commit) => !commit.startsWith("^")) ?? null };
}

/** Lay out, in `directory`, a repository that borrows the objects of `history`, with its `HEAD` commit as the branch's and its `origin/main`. */
async function layRepository(directory: string, history: History): Promise<void> {
  const repository = join(directory, ".git");
  await writeInto(join(repository, "HEAD"), `ref: ${COPY_BRANCH}\n`);
  await writeInto(join(repository, "config"), configOf(history.format));
  await writeInto(alternatesOf(directory), `${history.objects}\n`);
  for (const folder of ["refs", "hooks", "info"]) await mkdir(join(repository, folder), { recursive: true });
  if (history.head !== null) await writeInto(join(repository, COPY_BRANCH), `${history.head}\n`);
  if (history.base !== null) await writeInto(join(repository, BASE_REF), `${history.base}\n`);
  const copied = await attemptAsync(() => copyFile(history.shallow, join(repository, "shallow")));
  if (!copied.ok && (copied.error as NodeJS.ErrnoException).code !== "ENOENT") throw copied.error;
}

async function writeInto(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/** The settings of an empty repository of the object format `format`. */
function configOf(format: string): string {
  if (format === "sha1") return "[core]\n\trepositoryformatversion = 0\n";
  return `[core]\n\trepositoryformatversion = 1\n[extensions]\n\tobjectformat = ${format}\n`;
}
