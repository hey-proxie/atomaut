/**
 * The facts of one pull request's paperwork, read through the code host and `git` in the repository's clone (HEY-375). Every outside call is a seam, and a fact that cannot be read throws.
 */
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { isSettledPull } from "../../pulls/pr-state/settled-pull.ts";
import { treeRootOf } from "../../region-paths/tree-root.ts";
import { ACCEPTANCE_DIR, isAcceptancePath } from "../../specs/acceptance-file.ts";
import { repositorySlugOf } from "../board-view/pull-url.ts";
import { paperworkOf } from "./misses.ts";
import type { PaperworkFacts } from "./misses.types.ts";
import type { Clone, Commits, PaperworkRead, ReadSeams } from "./read.types.ts";

/**
 * Read one pull request and check its paperwork. A merged or closed one is over, so nothing is asked of it (HEY-530, HEY-543).
 * @param url the pull request's address
 * @param seams the outside calls
 */
export async function readPaperwork(url: string, seams: ReadSeams): Promise<PaperworkRead> {
  const state = await seams.state(url);
  if (state === null) throw new Error("the pull request could not be read");
  if (isSettledPull(state.view.state)) return { head: state.head, misses: [], unchecked: [], isSettled: true };
  const facts = await factsOf(url, state, seams);
  return { head: state.head, ...paperworkOf(facts) };
}

async function factsOf(url: string, state: ReviewState, seams: ReadSeams): Promise<PaperworkFacts> {
  const { body, headRefName, author } = state.view;
  const clone = await cloneOf(url, seams);
  const commits = await fetchedCommits(clone, state);
  return {
    body: typeof body === "string" ? body : "", branch: String(headRefName), author: author?.login, tree: clone.tree,
    ticket: await seams.ticket(),
    titles: seams.titles({ ...commits, checkout: clone.clone }),
    ...(await treeFacts(clone, commits)),
  };
}

/** The key and path of the one of `clones` whose origin, as `git` reads it, is the repository of `url`. */
async function cloneOf(url: string, { clones, git }: ReadSeams): Promise<Clone> {
  const repository = repositorySlugOf(url);
  if (repository === null) throw new Error(`${url} names no repository`);
  for (const [tree, clone] of Object.entries(clones)) {
    if (await originOf(clone, git) === repository.toLowerCase()) return { tree, clone, git: (arguments_) => git(clone, arguments_) };
  }
  throw new Error(`no clone of ${repository} is on this host`);
}

/**
 * The `owner/name` of the origin of `clone` as `git` reads it, or "" when it has none that can be read.
 * @param clone the clone's folder
 * @param git `git` in the clones
 */
async function originOf(clone: string, git: ReadSeams["git"]): Promise<string> {
  try {
    return addressOf(await git(clone, ["remote", "get-url", "origin"]));
  } catch {
    return "";
  }
}

/**
 * The `owner/name` a `git remote get-url` answer names, in lower case. PURE.
 * @param output what `git remote get-url origin` printed
 */
function addressOf(output: string): string {
  const address = output.trim().toLowerCase().replace(/\.git$/, "");
  return address.split(/[/:]/).slice(-2).join("/");
}

/** The merge base and the `head` of the pull request `view` describes, both fetched by `git` into its clone. */
async function fetchedCommits({ git }: Clone, { head, view }: ReviewState): Promise<Commits> {
  const { number, baseRefName } = view;
  if (typeof baseRefName !== "string") throw new TypeError("the pull request names no base branch");
  const tracked = `refs/remotes/origin/${baseRefName}`;
  await fetchTwice(git, ["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${baseRefName}:${tracked}`, `refs/pull/${number}/head`]);
  const mergeBase = await git(["merge-base", tracked, head]);
  return { base: mergeBase.trim(), head };
}

/**
 * Runs one `git` fetch, and runs it again when it fails: another read of the same clone may hold the base's ref.
 * @param git `git` in the clone
 * @param fetchArguments the arguments of the fetch
 */
async function fetchTwice(git: Clone["git"], fetchArguments: readonly string[]): Promise<void> {
  try {
    await git(fetchArguments);
  } catch {
    await git(fetchArguments);
  }
}

/** What the trees of `base` and `head` say to `git`: the changed and added paths, the root files and folders, the head's files and the acceptance folder. */
async function treeFacts({ git }: Clone, { base, head }: Commits): Promise<Pick<PaperworkFacts, "changed" | "added" | "root" | "headFiles" | "owesAcceptance" | "read">> {
  const diff = (only: readonly string[]) => namesIn(git, ["diff", "--name-only", "--no-renames", "-z", ...only, base, head]);
  const [changed, added] = [await diff([]), await diff(["--diff-filter=A"])];
  const sources = new Map(await Promise.all(added.filter(isAcceptancePath).map(async (path) => [path, await git(["show", `${head}:${path}`])] as const)));
  const acceptanceFolder = await namesIn(git, ["ls-tree", "--name-only", "-z", base, "--", ACCEPTANCE_DIR]);
  return {
    changed, added,
    ...(await listedTrees(git, { base, head })),
    owesAcceptance: acceptanceFolder.length > 0,
    read: (path) => sources.get(path) ?? "",
  };
}

/** The root files and folders of the trees of `base` and `head`, and every file of the head's, which is listed once, whole, by `git`. */
async function listedTrees(git: Clone["git"], { base, head }: Commits): Promise<Pick<PaperworkFacts, "root" | "headFiles">> {
  const entries = await namesIn(git, ["ls-tree", "-r", "-t", "-z", head]);
  const headRoot = entries.filter((entry) => !pathOf(entry).includes("/")).join("\0");
  return {
    root: treeRootOf([headRoot, await git(["ls-tree", "-z", base])]),
    headFiles: new Set(entries.filter((entry) => /^\d+ blob /.test(entry)).map(pathOf)),
  };
}

/** The path of one `git ls-tree` entry: what follows the tab of `tabbed`, after its mode, type and object. PURE. */
const pathOf = (tabbed: string): string => tabbed.slice(tabbed.indexOf("\t") + 1);

/**
 * The names a `git` command lists, NUL-separated.
 * @param git `git` in the clone
 * @param arguments_ the arguments of the command
 */
async function namesIn(git: Clone["git"], arguments_: readonly string[]): Promise<string[]> {
  const output = await git(arguments_);
  return output.split("\0").filter(Boolean);
}
