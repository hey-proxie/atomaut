/**
 * The git a pool test is given: no program is started. With no repository named it answers as git does in a folder that is no repository, which is what
 * the pool's tests met when they were given none and the real git ran in their temporary folders. A test that needs an answer names a
 * {@link Repository} as data. A command it does not know is refused by name, never answered with nothing.
 */
import type { Git } from "../worktree-ready/worktree.ts";

/**
 * What one checkout holds: the commit it is on, its branch, the remote's default branch, and every other ref it can name, each with its commit.
 * `refs` names them in full (`refs/heads/x`, `origin/develop`).
 */
export type Repository = Readonly<{ head: string; branch: string; base?: string; refs?: Readonly<Record<string, string>> }>;

/** Every git subcommand the board's code runs. Any other is a mistake in the code or a gap here, and is refused. */
const KNOWN = new Set(["add", "cat-file", "check-ignore", "checkout", "clone", "config", "diff", "fetch", "init", "log", "ls-remote", "ls-tree", "merge", "merge-base",
  "merge-tree", "push", "remote", "reset", "rev-list", "rev-parse", "show", "status", "symbolic-ref", "update-ref", "worktree"]);

const OUTSIDE = "fatal: not a git repository (or any of the parent directories): .git\n";

/**
 * A command that failed, in the shape `defaultGit` rejects with.
 * @param args the command's arguments
 * @param code git's exit status
 * @param stderr what git said
 */
const failed = (args: readonly string[], code: number, stderr: string): Error =>
  Object.assign(new Error(`Command failed: git ${args.join(" ")}\n${stderr}`), { code, stdout: "", stderr });

/**
 * The arguments from the subcommand on, after the `-c name=value` pairs before it.
 * @param args the command's arguments
 */
const commandOf = (args: readonly string[]): readonly string[] => (args[0] === "-c" ? commandOf(args.slice(2)) : args);

/** The commands a {@link Repository} answers, by their arguments joined; each gives git's output, or undefined to leave the command to the next. */
const READS: readonly ((repository: Repository, args: readonly string[]) => string | undefined)[] = [
  (repository, args) => (args.join(" ") === "rev-parse --abbrev-ref HEAD" ? `${repository.branch}\n` : undefined),
  (repository, args) => (args.join(" ") === "ls-remote --symref origin HEAD" && repository.base !== undefined ? `ref: refs/heads/${repository.base}\tHEAD\n` : undefined),
  (repository, args) => (args.slice(0, 2).join(" ") === "ls-remote origin" && args.length === 3 ? listed(repository, args[2]) : undefined),
  (repository, args) => (args[0] === "rev-parse" && args.length === 2 ? resolved(repository, args[1], failed(args, 128, `fatal: ambiguous argument '${args[1]}': unknown revision or path not in the working tree.\n`)) : undefined),
  (repository, args) => (args.slice(0, 3).join(" ") === "rev-parse --verify --quiet" && args.length === 4 ? resolved(repository, args[3], failed(args, 1, "")) : undefined),
];

/**
 * The line `ls-remote` prints for `ref`, or nothing when the remote has no such ref.
 * @param repository what the remote holds
 * @param ref the full name asked for
 */
function listed(repository: Repository, ref: string): string {
  const commit = commitOf(repository, ref);
  return commit === undefined ? "" : `${commit}\t${ref}\n`;
}

/**
 * The commit `name` stands for in `repository`, or undefined when it has no such ref.
 * @param repository what the checkout holds
 * @param name the ref as the command names it
 */
function commitOf(repository: Repository, name: string): string | undefined {
  if (name === "HEAD" || name === repository.branch || name === `refs/heads/${repository.branch}`) return repository.head;
  return repository.refs?.[name];
}

/**
 * The commit of `name` as `rev-parse` prints it; throws `unknown` when there is none.
 * @param repository what the checkout holds
 * @param name the ref asked for
 * @param unknown how git fails for this form of the command
 */
function resolved(repository: Repository, name: string, unknown: Error): string {
  const commit = commitOf(repository, name);
  if (commit === undefined) throw unknown;
  return `${commit}\n`;
}

/**
 * A `git` that starts nothing. It resolves a little later, as a real read does, so a caller that does not wait for it is still caught out.
 * @param repositoryAt what the checkout in a folder holds, or undefined for a folder that is no repository (every folder, by default)
 */
export const gitStandIn = (repositoryAt: (cwd: string) => Repository | undefined = () => undefined): Git => async (cwd, args) => {
  await new Promise((resolve) => setTimeout(resolve, 1));
  return answer(args, repositoryAt(cwd));
};

/**
 * What the stand-in answers to `args` for `repository`, or throws as git would.
 * @param args the command's arguments
 * @param repository what the checkout holds, or undefined outside a repository
 */
function answer(args: readonly string[], repository: Repository | undefined): string {
  const command = commandOf(args);
  if (!KNOWN.has(command[0])) throw new Error(`the git stand-in does not know \`git ${args.join(" ")}\``);
  if (repository === undefined) throw failed(args, 128, OUTSIDE);
  for (const read of READS) {
    const out = read(repository, command);
    if (out !== undefined) return out;
  }
  throw new Error(`the git stand-in cannot answer \`git ${args.join(" ")}\` from a repository's data`);
}
