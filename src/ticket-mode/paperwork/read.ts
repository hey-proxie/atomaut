/**
 * The facts of one pull request's paperwork, read through the code host and `git` in the repository's clone (HEY-375). Every outside call is a seam, and a fact that cannot be read throws.
 */
import type { ReviewState } from "../../plugins/contracts/code-host.ts";
import { treeRootOf } from "../../region-paths/tree-root.ts";
import { ACCEPTANCE_DIR, isAcceptancePath } from "../../specs/acceptance-file.ts";
import type { Sides } from "../../test-titles/test-titles-cli.ts";
import { repositorySlugOf } from "../board-view/pull-url.ts";
import { paperworkOf, type Paperwork, type PaperworkFacts, type TicketFacts } from "./misses.ts";

/** What the check of a pull request at `head` answers. */
export type PaperworkRead = Paperwork & Readonly<{ head: string }>;

export type ReadSeams = Readonly<{
  state: (url: string) => Promise<ReviewState | null>;
  /** The clones of the host, by key. */
  clones: Readonly<Record<string, string>>;
  /** `git` in a clone, its output; rejects when git cannot answer. */
  git: (clone: string, args: readonly string[]) => Promise<string>;
  titles: (args: Readonly<{ base: string; head: string; checkout: string }>) => Sides;
  /** What the run's ticket and plans state, or null for a pull request no run holds. */
  ticket: () => Promise<TicketFacts | null>;
}>;

/** A pull request's clone, the clone's key, and `git` in it. */
type Clone = Readonly<{ tree: string; clone: string; git: (args: readonly string[]) => Promise<string> }>;

/** The two commits a pull request's diff is between. */
type Commits = Readonly<{ base: string; head: string }>;

/**
 * Read one pull request and check its paperwork.
 * @param url the pull request's address
 * @param seams the outside calls
 */
export async function readPaperwork(url: string, seams: ReadSeams): Promise<PaperworkRead> {
  const state = await seams.state(url);
  if (state === null) throw new Error("the pull request could not be read");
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
    if (await originOf(clone, git) === repository.toLowerCase()) return { tree, clone, git: (args) => git(clone, args) };
  }
  throw new Error(`no clone of ${repository} is on this host`);
}

/** The `owner/name` of the origin of `clone` as `git` reads it, or "" when it has none that can be read. */
async function originOf(clone: string, git: ReadSeams["git"]): Promise<string> {
  try {
    const address = (await git(clone, ["remote", "get-url", "origin"])).trim().toLowerCase().replace(/\.git$/, "");
    return address.split(/[/:]/).slice(-2).join("/");
  } catch {
    return "";
  }
}

/** The merge base and the `head` of the pull request `view` describes, both fetched by `git` into its clone. A fetch is tried twice, since another read of the same clone may hold the base's ref. */
async function fetchedCommits({ git }: Clone, { head, view }: ReviewState): Promise<Commits> {
  const { number, baseRefName } = view;
  if (typeof baseRefName !== "string") throw new Error("the pull request names no base branch");
  const tracked = `refs/remotes/origin/${baseRefName}`;
  const fetchBaseAndHead = () => git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${baseRefName}:${tracked}`, `refs/pull/${number}/head`]);
  await fetchBaseAndHead().catch(fetchBaseAndHead);
  return { base: (await git(["merge-base", tracked, head])).trim(), head };
}

/** What the trees of `base` and `head` say to `git`: the changed and added paths, the root files and folders and the acceptance folder. */
async function treeFacts({ git }: Clone, { base, head }: Commits): Promise<Pick<PaperworkFacts, "changed" | "added" | "rootFiles" | "rootDirs" | "owesAcceptance" | "read">> {
  const names = async (args: readonly string[]): Promise<string[]> => (await git(args)).split("\0").filter(Boolean);
  const diff = (only: readonly string[]) => names(["diff", "--name-only", "--no-renames", "-z", ...only, base, head]);
  const [changed, added] = [await diff([]), await diff(["--diff-filter=A"])];
  const sources = new Map(await Promise.all(added.filter(isAcceptancePath).map(async (path) => [path, await git(["show", `${head}:${path}`])] as const)));
  return {
    changed, added,
    ...treeRootOf(await Promise.all([head, base].map((commit) => git(["ls-tree", "-z", commit])))),
    owesAcceptance: (await names(["ls-tree", "--name-only", "-z", base, "--", ACCEPTANCE_DIR])).length > 0,
    read: (path) => sources.get(path) ?? "",
  };
}
