/**
 * A stacked run's repositories, kept in memory: the bare origin, the clone's remote-tracking branches and the ticket's worktree on its own branch, with commits that have parents and files, so that a merge
 * conflicts where both sides changed a file. It answers the commands the pool gives a stack and throws by name for any other. `stacked-repo-stand-in.e2e.test.ts` holds it to real git.
 */
import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { present } from "../../../lib/present.ts";
import type { Git } from "../../worktree-ready/index.types.ts";
import type { Branches, Command, Commit, Files, MergedFiles, Write } from "./stacked-repository-stand-in.test.support.types.ts";


const SHA_CHARS = 40;
const NUMBER_CHARS = 7;

/** The files of a merge of `ours` and `theirs`, and those both changed differently since `base`. */
function mergeFiles(base: Files, ours: Files, theirs: Files): MergedFiles {
  const names = [...new Set([...Object.keys(ours), ...Object.keys(theirs)])].toSorted(compareCodeUnits);
  const conflicts = names.filter((name) => ours[name] !== theirs[name] && ours[name] !== base[name] && theirs[name] !== base[name]);
  const files = Object.fromEntries(names.map((name) => [name, (ours[name] === base[name] ? theirs[name] : ours[name])]));
  return { files, conflicts };
}

/** The repositories. They begin as a stacked run's do: the blocker's branch on `main`, the ticket's branch on that, all three pushed. */
class StackedRepository {
  private readonly commits = new Map<string, Commit>();
  private readonly origin = new Map<string, string>();
  private readonly tracking = new Map<string, string>();
  private checkedOut = "";
  private fetched = "";
  private unmerged: readonly string[] = [];
  private readonly names: Branches;
  readonly branchedAt: string;

  readonly git: Git = async (_cwd, arguments_) => {
    const at = arguments_.findIndex((argument, index) => argument !== "-c" && arguments_[index - 1] !== "-c");
    const command = this.commandNamed(arguments_[at]);
    if (command === undefined) throw new Error(`the stacked repository stand-in does not know \`git ${arguments_.join(" ")}\``);
    return command(arguments_.slice(at + 1));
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
      "ls-remote": (arguments_) => this.listRemote(present(arguments_.at(-1), "the last argument of the command")), "update-ref": () => "", "rev-parse": (arguments_) => `${this.resolve(present(arguments_.at(-1), "the last argument of the command"))}\n`,
      log: () => "t\nt@example.invalid\n", "merge-base": (arguments_) => this.ancestry(arguments_), merge: (arguments_) => this.merge(arguments_), fetch: (arguments_) => this.fetchBranch(present(arguments_.at(-1), "the last argument of the command")),
      diff: () => this.listed(""), status: () => this.listed("UU "), push: (arguments_) => this.push(arguments_), reset: (arguments_) => this.moveTo(this.resolveLast(arguments_)),
    };
    return commands[name];
  }

  /**
   * The commit that the command's last argument names.
   * @param arguments_ the arguments of the command
   */
  private resolveLast(arguments_: readonly string[]): string {
    const last = present(arguments_.at(-1), "the last argument of the command");
    return this.resolve(last);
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
    return present(this.commits.get(sha), "the commit with that sha");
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

  private ancestry(arguments_: readonly string[]): string {
    const [older, newer] = arguments_.slice(-2).map((name) => this.resolve(name)) as [string, string];
    if (!this.isAncestor(older, newer)) throw new Error("exit status 1");
    return "";
  }

  private isAncestor(older: string, newer: string): boolean {
    return this.historyOf(newer).includes(older);
  }

  /** `sha` and every commit it descends from, nearest first. */
  private historyOf(sha: string): string[] {
    const seen = [sha];
    let level = [sha];
    while (level.length > 0) {
      level = [...new Set(level.flatMap((each) => [...this.commitOf(each).parents]))].filter((parent) => !seen.includes(parent));
      seen.push(...level);
    }
    return seen;
  }

  private fetchBranch(branch: string): string {
    const found = this.origin.get(branch);
    if (found === undefined) throw new Error(`fatal: couldn't find remote ref ${branch}`);
    this.tracking.set(branch, found);
    this.fetched = found;
    return "";
  }

  private push(arguments_: readonly string[]): string {
    const [from, to] = present(arguments_.at(-1), "the last argument of the command").split(":") as [string, string | undefined];
    if (arguments_.includes("--delete")) return this.drop(from);
    if (!arguments_.includes("--dry-run")) this.publish(to ?? from, this.resolve(to === undefined ? "HEAD" : from));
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

  private merge(arguments_: readonly string[]): string {
    if (arguments_.includes("--abort")) return this.abort();
    const theirs = this.resolve(present(arguments_.at(-1), "the last argument of the command"));
    return arguments_.includes("--ff-only") ? this.fastForward(theirs) : this.mergeCommit(theirs);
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
    const base = present(this.historyOf(this.checkedOut).find((sha) => this.isAncestor(sha, theirs)), "the merge base commit of the two heads");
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
export const stackedRepositoryStandIn = (names?: Branches): StackedRepository => new StackedRepository(names ?? { blocker: "nbf-1-fit", own: "nbf-2" });
