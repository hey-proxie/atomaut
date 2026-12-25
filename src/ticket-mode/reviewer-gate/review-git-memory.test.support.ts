/**
 * Test support: the git calls a review makes (`REVIEW_GIT`), answered from two repositories held in memory, the `origin` and the reviewer's clone of it. `review-git-memory.e2e.test.ts`
 * runs one list of cases against this and git. It starts no program. The calls are matched word for word, and one it does not know is refused by name.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { differing, MemoryRepository } from "../../lib/memory-repository.test.support.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import type { GitAsync } from "./reviewer-start-async.ts";

/** A repository in memory with a `main` that holds `base.ts`, and the clone of it, whose `origin/main` stays at that first commit whatever `main` becomes. */
export function memoryReview() {
  const dir = tmpDir("review-git-memory-");
  const origin = new MemoryRepository(join(dir, "origin"));
  mkdirSync(origin.dir);
  const first = commitIn(origin, "base", ["base.ts"]);
  const clone = new MemoryRepository(join(dir, "clone"));
  mkdirSync(clone.dir);
  copyCommit(origin, clone, first);
  clone.refs.set("refs/remotes/origin/main", first);
  const trees = new Map<string, string>();
  const world = { origin, clone, trees };
  return { dir, ...world, ...seamsOf(world) };
}

/** The calls of `world` by folder (`git`), and in its clone alone (`inClone`). */
const seamsOf = (world: World) => ({ git: memoryReviewGit(world), inClone: async (args: string[]) => answer(world, { at: world.clone.dir, args }) });

/** Writes `files` in `repository` and commits them with `message`, answering the commit. */
export function commitIn(repository: MemoryRepository, message: string, files: readonly string[]): string {
  write(repository, message, files);
  return repository.commit(message);
}

/** Writes `files` in the working tree of `repository`, each holding `message` and its own name. */
export function write(repository: MemoryRepository, message: string, files: readonly string[]): void {
  for (const file of files) {
    mkdirSync(dirname(join(repository.dir, file)), { recursive: true });
    writeFileSync(join(repository.dir, file), `${message}: ${file}\n`);
  }
}

/** Moves the file `from` to `to` in `repository` and commits it. */
export function moveIn(repository: MemoryRepository, from: string, to: string): string {
  writeFileSync(join(repository.dir, to), repository.files("HEAD").get(from)!);
  rmSync(join(repository.dir, from));
  return repository.commit("move");
}

/** The paths `one` and `other` hold differently in `repository`, a rename on both sides. */
export const changedIn = (repository: MemoryRepository, one: string, other: string): string[] => differing(repository.files(one), repository.files(other));

/** The commit `sha` of `from`, and every commit it comes from, put into `to` in the order they were made. */
function copyCommit(from: MemoryRepository, to: MemoryRepository, sha: string): void {
  const wanted = from.ancestors(sha);
  for (const [known, commit] of from.commits) if (wanted.has(known)) to.commits.set(known, commit);
}

/** The two repositories and the trees of the clone, each by its path with the commit it is at. */
type World = { origin: MemoryRepository; clone: MemoryRepository; trees: Map<string, string> };

/** One git call: the folder it is run in (`-C`), and what follows. */
type Call = { at: string; args: readonly string[] };

const memoryReviewGit = (world: World): GitAsync => async (cmd, argv) => {
  const [flag, at, ...args] = argv;
  if (cmd !== "git" || flag !== "-C" || at === undefined) throw unknown([cmd, ...argv]);
  return answer(world, { at, args });
};

const unknown = (args: readonly string[]): Error => new Error(`the stand-in git does not answer \`${args.join(" ")}\``);

/** The answer of each call, by the words it begins with. Each takes what follows them. */
const COMMANDS: [readonly string[], (world: World, rest: readonly string[], at: string) => string][] = [
  [["fetch", "--quiet", "origin"], (world, [refspec]) => fetch(world, refspec!, { tracking: true })],
  [["fetch", "--quiet", "--refmap=", "origin"], (world, [refspec]) => fetch(world, refspec!, { tracking: false })],
  [["rev-parse", "--verify"], ({ clone }, [ref]) => `${clone.resolve(ref!)}\n`],
  [["rev-parse", "HEAD"], ({ trees }, _rest, at) => `${treeAt(trees, at)}\n`],
  [["merge-base"], ({ clone }, [ref, head]) => `${clone.mergeBase(ref!, head!)}\n`],
  [["diff", "--name-only", "--no-renames", "-z"], ({ clone }, [one, other]) => changedIn(clone, one!, other!).map((path) => `${path}\0`).join("")],
  [["worktree", "add", "--quiet", "--force", "--detach"], ({ trees }, [path, head]) => addTree(trees, path!, head!)],
  [["checkout", "--quiet", "--detach"], ({ trees }, [head], at) => { treeAt(trees, at); trees.set(at, head!); return ""; }],
];

function answer(world: World, { at, args }: Call): string {
  const found = COMMANDS.find(([words]) => words.every((word, index) => args[index] === word));
  if (found === undefined) throw unknown(args);
  const [words, command] = found;
  return command(world, args.slice(words.length), at);
}

/** The commit the tree at `at` is at, read from `trees`; git refuses a folder it has no tree at. */
function treeAt(trees: Map<string, string>, at: string): string {
  const head = trees.get(at);
  if (head === undefined) throw failure(`fatal: cannot change to '${at}': No such file or directory`);
  return head;
}

function addTree(trees: Map<string, string>, path: string, head: string): string {
  mkdirSync(path, { recursive: true });
  trees.set(path, head);
  return "";
}

/**
 * The fetch of `refspec` from the `origin` into the `clone`. Without `--refmap=` (`tracking`), git also moves the clone's `origin/<branch>` for a branch it fetches.
 * A refspec with no `+` refuses to move a ref to a commit that does not come from the one it is at, as git does.
 */
function fetch({ origin, clone }: World, refspec: string, { tracking }: { tracking: boolean }): string {
  const [source, into] = refspec.replace(/^\+/, "").split(":") as [string, string];
  const branch = source.replace(/^refs\/heads\//, "");
  const sha = origin.refs.get(branch);
  if (sha === undefined) throw failure(`fatal: couldn't find remote ref ${source}`);
  copyCommit(origin, clone, sha);
  const held = clone.refs.get(into);
  if (!refspec.startsWith("+") && held !== undefined && !clone.ancestors(sha).has(held)) throw failure(` ! [rejected] ${source} -> ${into} (non-fast-forward)`);
  clone.refs.set(into, sha);
  if (tracking && branch !== source) clone.refs.set(`refs/remotes/origin/${branch}`, sha);
  return "";
}

/** A failed call that wrote `stderr`, in git's own error shape. */
const failure = (stderr: string): Error => Object.assign(new Error(`Command failed: git\n${stderr}`), { code: 128, status: 128, stderr: `${stderr}\n` });
