// @ts-check
/**
 * What a command of `budget run` is, whatever `--name` the run chose, so its memory is learnt by it (HEY-467): `<repository>:<folder>:<hash>`.
 *
 * THE WORDS ARE NEVER SENT, STORED OR LOGGED: arguments can hold secrets, so only a hash of them is in the key. Of the remote's URL only its path is read, never its credential.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { basename, dirname, relative } from "node:path";

import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";
import type { Checkout, CheckoutReads, Git } from "./command-key.types.ts";
import { pastTimingWrappers } from "./one-process.ts";

/** The longest key: the longest text the socket takes. */
const KEY_LIMIT = 200;
const HASH_DIGITS = 16;
const GIT_MS = 10_000;

/** This process's folder, and `git` read in the folder named and in no repository that the environment names. */
export const liveCheckoutReads: CheckoutReads = {
  cwd: () => process.cwd(),
  git: (folder, commandArguments) => new Promise((done, failed) => {
    execFile("git", ["-C", folder, ...commandArguments], { timeout: GIT_MS, env: sandboxGitEnvironment({ LC_ALL: "C" }) }, (error, stdout, stderr) => {
      if (error === null) done(stdout);
      else failed(new Error(stderr.trim().split("\n", 1)[0] || error.message));
    });
  }),
};

/** The key of the command `argv` run where `reads` says, or undefined when a read failed or it would be too long. */
export async function commandKeyOf(argv: readonly string[], reads: CheckoutReads): Promise<string | undefined> {
  const made = await attemptAsync(() => keyOf(argv, reads));
  return made.ok && made.value.length <= KEY_LIMIT ? made.value : undefined;
}

/** {@link commandKeyOf} of `argv`, read at `cwd` with `git`; rejects when a read fails. */
async function keyOf(argv: readonly string[], { cwd, git }: CheckoutReads): Promise<string> {
  const { repository, folder, root } = await checkoutOf(cwd(), git);
  const words = pastTimingWrappers(argv).map((word) => (root === null ? word : withoutRoot(word, root)));
  const hash = createHash("sha256").update(JSON.stringify(words)).digest("hex").slice(0, HASH_DIGITS);
  return `${repository}:${folder}:${hash}`;
}

/** `word` with the checkout's `root` in it replaced, so two worktrees agree; a longer folder's name that only starts with it is left. PURE. */
const withoutRoot = (word: string, root: string): string => word.replaceAll(new RegExp(String.raw`${RegExp.escape(root)}(?![\w.-])`, "g"), "<root>");

/** The repository `folder` is in and where in it, read with `git`; outside git, the folder itself. */
async function checkoutOf(folder: string, git: Git): Promise<Checkout> {
  const read = await attemptAsync(() => git(folder, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]));
  if (!read.ok) {
    if (messageOf(read.error).includes("not a git repository")) return { repository: folder, folder: ".", root: null };
    throw read.error;
  }
  const [root = "", common = ""] = read.value.split("\n", 2);
  const url = await git(folder, ["config", "--default", "", "--get", "remote.origin.url"]);
  return { repository: repositoryOf(url.trim()) || basename(dirname(common)), folder: relative(root, folder) || ".", root };
}

/** `owner/repo` of the remote's `url`, from its path alone; empty for no remote. PURE. */
function repositoryOf(url: string): string {
  const path = url.includes("://") ? new URL(url).pathname : url.replace(/^[^/]*:/, "");
  return path.replace(/\/+$/, "").replace(/\.git$/, "").split("/").filter(Boolean).slice(-2).join("/");
}
