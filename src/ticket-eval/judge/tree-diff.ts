/**
 * The diff of what a builder left against the task tree it started from. The builder wrote its folder, so git never works in it: its files are copied out, with every `.git`,
 * dependency folder and special file left behind, and staged by a repository of this module's own, whose attributes no file of the builder's overrides.
 */
import { execFileSync } from "node:child_process";
import { cpSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { Places, Reader, ScratchUse, Staged, StagingGit, TreePatch } from "./judge.types.ts";

const BIG_BUFFER = 64 * 1024 * 1024;
const GIT_TIMEOUT_MS = 120_000;
/** Folders that are never a builder's work: a repository's own data, and installed dependencies. */
const LEFT_BEHIND = new Set([".git", "node_modules"]);
/** Every file is read byte for byte, whatever a `.gitattributes` of the builder's says. */
const ATTRIBUTES = "* -text -eol -ident -filter -working-tree-encoding\n";
/** No setting of the host's or the user's reaches the diff. */
const SETTINGS = ["core.hooksPath=/dev/null", "core.fsmonitor=false", "core.autocrlf=false", "core.excludesFile=/dev/null", "core.attributesFile=/dev/null"];
const GITLINK = "160000 ";
/** A difference as it is, whatever a setting or an attribute would make of it. */
const PLAIN = ["--no-ext-diff", "--no-textconv", "--no-renames", "--no-color"];

/**
 * The diff of the files in `tree` against the `HEAD` of `base`, as text. Nothing is written to either folder.
 * @param base the task tree, as the run made it
 * @param tree the folder a builder left
 */
export const treeDiff = (base: string, tree: string): string =>
  throughScratch(base, tree, ({ git, head }) => git(["diff", "--cached", "--text", ...PLAIN, head]));

/**
 * The change as a patch that `git apply` takes, binary files and modes included, and its size. Both folders are staged the same way and compared with
 * each other, so what the copy leaves behind or reads as other bytes than the commit holds is no change of the builder's. Nothing is written to either.
 * The patch is bytes, one character each (`latin1`), so a file that is not UTF-8 is not altered: write it with that encoding.
 * @param base the task tree, as the run made it
 * @param tree the folder a builder left
 */
export const treePatch = (base: string, tree: string): TreePatch => inScratch((scratch) => patchBetween({ scratch, base: resolve(base), tree: resolve(tree) }));

/** The patch from the files of `base` to those of `tree`, staged in `scratch`: the builder's files are added over the index the starting tree was staged in. */
function patchBetween({ scratch, base, tree }: Places): TreePatch {
  const repository = repositoryOver(join(scratch, "repository"), base);
  const start = join(scratch, "start");
  copyOut(base, start);
  const from = stagedIn(start, repository, headOf(scratch, base))(["write-tree"]).trim();
  const files = join(scratch, "files");
  copyOut(tree, files);
  const git = gitOn(files, repository);
  git(["add", "--all"]);
  const between = ["--cached", ...PLAIN, from];
  return { patch: git(["diff", "--binary", "--full-index", ...between], "latin1"), changedLines: linesOf(git(["diff", "--numstat", ...between])) };
}

/** The added and removed lines `numstat` counts. A file with none, such as a binary one or a changed mode, counts as one, so it is still a change. PURE. */
function linesOf(numstat: string): number {
  let lines = 0;
  const counts = numstat.split("\n").filter(Boolean);
  for (const counted of counts) {
    const [added, removed] = counted.split("\t", 2);
    lines += Math.max(1, (Number(added) || 0) + (Number(removed) || 0));
  }
  return lines;
}

/** What `read` answers of the files of `tree`, staged over the `HEAD` of `base`. */
const throughScratch = <Read>(base: string, tree: string, read: Reader<Read>): Read => inScratch((scratch) => read(stagedThrough({ scratch, base: resolve(base), tree: resolve(tree) })));

/** What `use` answers with a folder of its own, which is removed again. */
function inScratch<Read>(use: ScratchUse<Read>): Read {
  const scratch = mkdtempSync(join(tmpdir(), "atomaut-judge-diff-"));
  try {
    return use(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Stages `tree` against `base` through a repository and a copy of the files in `scratch`. */
function stagedThrough({ scratch, base, tree }: Places): Staged {
  const files = join(scratch, "files");
  copyOut(tree, files);
  const repository = repositoryOver(join(scratch, "repository"), base);
  const head = headOf(scratch, base);
  return { git: stagedIn(files, repository, head), head };
}

const headOf = (scratch: string, base: string): string => gitIn(scratch, [`--git-dir=${join(base, ".git")}`])(["rev-parse", "HEAD"]).trim();

const gitOn = (files: string, repository: string): StagingGit => gitIn(files, [`--git-dir=${repository}`, `--work-tree=${files}`]);

/** Git on the files in `files`, staged over `head` in the index of `repository`. */
function stagedIn(files: string, repository: string, head: string): StagingGit {
  const git = gitOn(files, repository);
  stage(git, head);
  return git;
}

/** Copies the builder's files from `tree` into `files`. A link stays a link, and a pipe or a socket, which would never end, is not read. */
function copyOut(tree: string, files: string): void {
  cpSync(tree, files, { recursive: true, verbatimSymlinks: true, filter: isCopied });
}

function isCopied(path: string): boolean {
  const entry = lstatSync(path);
  return !LEFT_BEHIND.has(basename(path)) && (entry.isFile() || entry.isDirectory() || entry.isSymbolicLink());
}

/** Makes an empty repository in `folder` that reads the objects of `base`, and answers it. */
function repositoryOver(folder: string, base: string): string {
  mkdirSync(folder);
  gitIn(folder, [])(["init", "--quiet", "--bare", "--template=", "."]);
  mkdirSync(join(folder, "info"), { recursive: true });
  writeFileSync(join(folder, "info", "attributes"), ATTRIBUTES);
  writeFileSync(join(folder, "objects", "info", "alternates"), `${join(base, ".git", "objects")}\n`);
  return folder;
}

/** What runs git in `cwd` on the repository `words` name. */
function gitIn(cwd: string, words: readonly string[]): StagingGit {
  const environment = sandboxGitEnvironment({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  const settings = SETTINGS.flatMap((setting) => ["-c", setting]);
  return (command, encoding = "utf8") =>
    execFileSync("git", [...settings, ...words, ...command], { cwd, env: environment, encoding, maxBuffer: BIG_BUFFER, timeout: GIT_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });
}

/** Stages every file with `git` over the commit `head`. A submodule is taken out first, so what stands in its folder is read as files. */
function stage(git: StagingGit, head: string): void {
  git(["read-tree", head]);
  for (const path of submodules(git)) git(["update-index", "--force-remove", "--", path]);
  git(["add", "--all"]);
}

const submodules = (git: StagingGit): string[] =>
  git(["ls-files", "--stage", "-z"]).split("\0").filter((line) => line.startsWith(GITLINK)).map((line) => line.slice(line.indexOf("\t") + 1));
