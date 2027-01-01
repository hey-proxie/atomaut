/**
 * The repository of a copy (HEY-621). Tests ask git for more than the tree: what a change added since its base, for one. So the copy's one commit, made of the files as they are, has the checkout's
 * `HEAD` as its parent, and `origin/main` is the checkout's. Its remote `origin` has the checkout's address (HEY-661), without credentials and with no way to push. The history is borrowed through git's alternates file, never copied, and git writes no object into the checkout.
 * The repository is laid out here rather than by `git init`, so that a copy starts four programs: two read the checkout, two make the commit.
 */
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { gitIn } from "../git.ts";
import type { History } from "./copy-repository.types.ts";

const COPY_GIT_SETTINGS = ["user.name=break-check", "user.email=break-check@localhost.invalid", "commit.gpgsign=false", "core.hooksPath=/dev/null", "maintenance.auto=false", "gc.auto=0"];
/** The branch of the copy's one commit. */
const COPY_BRANCH = "refs/heads/main";
const BASE_REF = "refs/remotes/origin/main";
/** Where a push to a copy's `origin` goes: a path that can be no repository, since a run with no sandbox has the network. */
const NO_PUSH = "/dev/null/break-check-pushes-nothing";
/** The user name and password of an http(s) address. */
const CREDENTIALS = /(https?:\/\/)[^/?#]*@/i;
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
  const [history, origin] = await Promise.all([historyOf(root), originOf(root)]);
  await layRepository(directory, { ...history, origin });
  await gitIn(directory, [...settings, "add", "--all", "--force"]);
  await gitIn(directory, [...settings, "commit", "--quiet", "--no-verify", "--allow-empty", "--message=the copy break-check breaks"]);
}

/**
 * The `History` of the checkout at `root`, but for its `origin`, asked once. A ref that is not there prints nothing, so `origin/main` is asked as a pattern, which may match nothing, and `HEAD` after `--not`, which
 * marks its commit with a `^`. `HEAD` comes last: where there is no commit yet, git reads it and all after it as file names.
 */
async function historyOf(root: string): Promise<Omit<History, "origin">> {
  const printed = await gitIn(root, ["rev-parse", "--path-format=absolute", "--show-object-format", "--git-path", "objects", "--git-path", "shallow", "--revs-only", `--glob=${BASE_PATTERN}`, "--not", "HEAD"]);
  const [format, objects, shallow, ...commits] = printed.split("\n").filter(Boolean);
  const head = commits.find((commit) => commit.startsWith("^"))?.slice(1) ?? null;
  return { format, objects, shallow, head, base: commits.find((commit) => !commit.startsWith("^")) ?? null };
}

/** The address of the `origin` of the checkout at `root`, without credentials; empty when it has none. */
async function originOf(root: string): Promise<string> {
  const printed = await gitIn(root, ["config", "--default", "", "--get", "remote.origin.url"]);
  return printed.replace(/\n$/, "").replace(CREDENTIALS, "$1");
}

/** Lay out, in `directory`, a repository that borrows the objects of `history`, with its `HEAD` commit as the branch's and its `origin/main`. */
async function layRepository(directory: string, history: History): Promise<void> {
  const repository = join(directory, ".git");
  await writeInto(join(repository, "HEAD"), `ref: ${COPY_BRANCH}\n`);
  await writeInto(join(repository, "config"), configOf(history));
  await writeInto(alternatesOf(directory), `${history.objects}\n`);
  for (const folder of ["refs", "hooks", "info"]) await mkdir(join(repository, folder), { recursive: true });
  if (history.head !== null) await writeInto(join(repository, COPY_BRANCH), `${history.head}\n`);
  if (history.base !== null) await writeInto(join(repository, BASE_REF), `${history.base}\n`);
  if (existsSync(history.shallow)) await copyFile(history.shallow, join(repository, "shallow"));
}

async function writeInto(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/** The settings of an empty repository of the object `format` and the `origin` of a checkout. */
function configOf({ format, origin }: History): string {
  return `${coreOf(format)}${origin === "" ? "" : remoteOf(origin)}`;
}

/** The section of the remote `origin` at the address `url`. */
function remoteOf(url: string): string {
  return `[remote "origin"]\n\turl = "${url.replaceAll(/["\\]/g, String.raw`\$&`)}"\n\tpushurl = ${NO_PUSH}\n`;
}

/** The settings of the object format `format`. */
function coreOf(format: string): string {
  if (format === "sha1") return "[core]\n\trepositoryformatversion = 0\n";
  return `[core]\n\trepositoryformatversion = 1\n[extensions]\n\tobjectformat = ${format}\n`;
}
