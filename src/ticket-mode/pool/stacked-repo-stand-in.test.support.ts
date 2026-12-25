/**
 * A stacked run's repositories, kept in memory: the bare origin, the clone's remote-tracking branches and the ticket's worktree on its own branch, with commits that have parents and files, so that a merge
 * conflicts where both sides changed a file. It answers the commands the pool gives a stack and throws by name for any other. `stacked-repo-stand-in.e2e.test.ts` holds it to real git.
 */
import type { Git } from "../worktree-ready/index.types.ts";

type Files = Readonly<Record<string, string>>;
type Commit = Readonly<{ parents: readonly string[]; files: Files }>;
type Command = (args: readonly string[]) => string;
type Write = Readonly<{ file: string; text: string }>;
/** The blocker's branch and the ticket's own. */
type Branches = Readonly<{ blocker: string; own: string }>;

const SHA_CHARS = 40;
const NUMBER_CHARS = 7;

/** The files of a merge of `ours` and `theirs`, and those both changed differently since `base`. */
function mergeFiles(base: Files, ours: Files, theirs: Files): { files: Files; conflicts: string[] } {
  const names = [...new Set([...Object.keys(ours), ...Object.keys(theirs)])].sort();
  const conflicts = names.filter((name) => ours[name] !== theirs[name] && ours[name] !== base[name] && theirs[name] !== base[name]);
  const files = Object.fromEntries(names.map((name) => [name, (ours[name] === base[name] ? theirs[name] : ours[name])!]));
  return { files, conflicts };
}

/** The repositories. They begin as a stacked run's do: the blocker's branch on `main`, the ticket's branch on that, all three pushed. */
class StackedRepo {
  private readonly commits = new Map<string, Commit>();
  private readonly origin = new Map<string, string>();
  private readonly tracking = new Map<string, string>();
  private checkedOut = "";
  private fetched = "";
  private unmerged: readonly string[] = [];
  private readonly names: Branches;
  readonly branchedAt: string;

  readonly git: Git = async (_cwd, args) => {
    const at = args.findIndex((arg, index) => arg !== "-c" && args[index - 1] !== "-c");
    const command = this.commandNamed(args[at]!);
    if (command === undefined) throw new Error(`the stacked repository stand-in does not know \`git ${args.join(" ")}\``);
    return command(args.slice(at + 1));
  };
  head = (): string => this.checkedOut;
  parents = (sha: string = this.checkedOut): readonly string[] => this.commitOf(sha).parents;
  onOrigin = (branch: string): string | undefined => this.origin.get(branch);
  tracked = (branch: string): string | undefined => this.tracking.get(branch);
  /**
   * As before `branch` was pushed.
   * @param branch the branch to take off the origin
   */
  forget = (branch: string): void => void this.origin.delete(branch);
  /**
   * The blocker's worker commits and pushes.
   * @param file the file it writes
   * @param text what it writes there
   */
  moveBlocker = (file: string, text: string): string => {
    const sha = this.commitOn(this.origin.get(this.names.blocker) ?? this.branchedAt, { file, text });
    this.origin.set(this.names.blocker, sha);
    return sha;
  };
  /**
   * The ticket's worker merges a commit in, commits and pushes.
   * @param theirs the commit it merges
   * @param text what it settles every conflict with
   */
  mergeByHand = (theirs: string, text: string): string => {
    const { files, conflicts } = this.mergeOf(theirs);
    this.commitMerge(theirs, { ...files, ...Object.fromEntries(conflicts.map((name) => [name, text])) });
    this.publish(this.names.own, this.checkedOut);
    return this.checkedOut;
  };

  constructor(names: Branches) {
    this.names = names;
    const main = this.addCommit([], {});
    this.branchedAt = this.commitOn(main, { file: "blocker.txt", text: "one\n" });
    this.checkedOut = this.commitOn(this.branchedAt, { file: "ticket.txt", text: "ours\n" });
    this.publish("main", main);
    this.publish(names.blocker, this.branchedAt);
    this.publish(this.names.own, this.checkedOut);
  }

  private commandNamed(name: string): Command | undefined {
    const commands: Readonly<Record<string, Command>> = {
      "ls-remote": (args) => this.listRemote(args.at(-1)!), "update-ref": () => "", "rev-parse": (args) => `${this.resolve(args.at(-1)!)}\n`,
      log: () => "t\nt@example.invalid\n", "merge-base": (args) => this.ancestry(args), merge: (args) => this.merge(args), fetch: (args) => this.fetchBranch(args.at(-1)!),
      diff: () => this.listed(""), status: () => this.listed("UU "), push: (args) => this.push(args), reset: (args) => this.moveTo(this.resolve(args.at(-1)!)),
    };
    return commands[name];
  }

  private addCommit(parents: readonly string[], files: Files): string {
    const sha = String(this.commits.size + 1).padStart(NUMBER_CHARS, "a").padEnd(SHA_CHARS, "0");
    this.commits.set(sha, { parents, files });
    return sha;
  }

  private commitOn(parent: string, { file, text }: Write): string {
    return this.addCommit([parent], { ...this.commitOf(parent).files, [file]: text });
  }

  private commitOf(sha: string): Commit {
    return this.commits.get(sha)!;
  }

  private publish(branch: string, sha: string): void {
    this.origin.set(branch, sha);
    this.tracking.set(branch, sha);
  }

  private resolve(name: string): string {
    const named: Record<string, string> = { HEAD: this.checkedOut, FETCH_HEAD: this.fetched };
    const found = named[name] ?? (name.startsWith("origin/") ? this.tracking.get(name.slice("origin/".length)) : undefined) ?? (this.commits.has(name) ? name : undefined);
    if (found === undefined) throw new Error(`fatal: ambiguous argument '${name}': unknown revision`);
    return found;
  }

  private listRemote(ref: string): string {
    const sha = this.origin.get(ref.replace("refs/heads/", ""));
    return sha === undefined ? "" : `${sha}\t${ref}\n`;
  }

  private listed(mark: string): string {
    return this.unmerged.map((name) => `${mark}${name}\n`).join("");
  }

  private ancestry(args: readonly string[]): string {
    const [older, newer] = args.slice(-2).map((name) => this.resolve(name)) as [string, string];
    if (!this.isAncestor(older, newer)) throw new Error("exit status 1");
    return "";
  }

  private isAncestor(older: string, newer: string): boolean {
    return this.historyOf(newer).includes(older);
  }

  /** `sha` and every commit it descends from, nearest first. */
  private historyOf(sha: string): string[] {
    const seen = new Set([sha]);
    for (const each of seen) this.commitOf(each).parents.forEach((parent) => seen.add(parent));
    return [...seen];
  }

  private fetchBranch(branch: string): string {
    const found = this.origin.get(branch);
    if (found === undefined) throw new Error(`fatal: couldn't find remote ref ${branch}`);
    this.tracking.set(branch, found);
    this.fetched = found;
    return "";
  }

  private push(args: readonly string[]): string {
    const [from, to] = args.at(-1)!.split(":") as [string, string | undefined];
    if (args.includes("--delete")) return this.drop(from);
    if (!args.includes("--dry-run")) this.publish(to ?? from, this.resolve(to === undefined ? "HEAD" : from));
    return "";
  }

  private drop(branch: string): string {
    this.origin.delete(branch);
    this.tracking.delete(branch);
    return "";
  }

  private moveTo(sha: string): string {
    this.checkedOut = sha;
    return "";
  }

  private merge(args: readonly string[]): string {
    if (args.includes("--abort")) return this.abort();
    const theirs = this.resolve(args.at(-1)!);
    return args.includes("--ff-only") ? this.fastForward(theirs) : this.mergeCommit(theirs);
  }

  private abort(): string {
    this.unmerged = [];
    return "";
  }

  private fastForward(theirs: string): string {
    if (!this.isAncestor(this.checkedOut, theirs)) throw new Error("fatal: Not possible to fast-forward, aborting.");
    return this.moveTo(theirs);
  }

  /** The merge of `theirs` into the head, from the newest commit both descend from. */
  private mergeOf(theirs: string): ReturnType<typeof mergeFiles> {
    const base = this.historyOf(this.checkedOut).find((sha) => this.isAncestor(sha, theirs))!;
    return mergeFiles(this.commitOf(base).files, this.commitOf(this.checkedOut).files, this.commitOf(theirs).files);
  }

  private mergeCommit(theirs: string): string {
    if (this.isAncestor(theirs, this.checkedOut)) return "";
    const { files, conflicts } = this.mergeOf(theirs);
    this.unmerged = conflicts;
    if (conflicts.length > 0) throw new Error("Automatic merge failed; fix conflicts and then commit the result.");
    return this.commitMerge(theirs, files);
  }

  private commitMerge(theirs: string, files: Files): string {
    return this.moveTo(this.addCommit([this.checkedOut, theirs], files));
  }
}

/**
 * The stacked repositories: the `git` over them, and what a test reads of them and does to them as the blocker or the worker would.
 * @param names the blocker's branch and the ticket's own
 */
export const stackedRepoStandIn = (names: Branches = { blocker: "nbf-1-fit", own: "nbf-2" }): StackedRepo => new StackedRepo(names);
