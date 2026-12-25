/**
 * The git a pool test is given: no program is started. With no repository named it answers as git does in a folder that is no repository, which is what
 * the pool's tests met when they were given none and the real git ran in their temporary folders. A test that needs an answer names a
 * {@link Repository} as data. A command it does not know is refused by name, never answered with nothing. `git-stand-in.e2e.test.ts` holds it to real git.
 */
import type { Git } from "../worktree-ready/index.types.ts";

/**
 * What one checkout holds. Refs are named in full (`refs/heads/x`, `origin/develop`), each with its commit.
 * `committed` is what `HEAD` changed beyond a base, `status` the entries of `status --porcelain=v1 -z` (a rename's is its new path, a NUL and its old one), `files` what the default branch tracks,
 * `conflicts` the files a dry merge finds in conflict, `merge` how a real merge fails, and `pushRefused` what the remote says to a push.
 */
export type Repository = Readonly<{
  head: string; branch: string; base?: string; refs?: Readonly<Record<string, string>>; committed?: readonly string[]; status?: readonly string[];
  files?: Readonly<Record<string, string>>; conflicts?: readonly string[]; merge?: Readonly<{ unmerged: readonly string[] }>; pushRefused?: string;
}>;

/** Every git subcommand the board's code runs. Any other is a mistake in the code or a gap here, and is refused. */
const KNOWN = new Set(["add", "cat-file", "check-ignore", "checkout", "clone", "config", "diff", "fetch", "init", "log", "ls-remote", "ls-tree", "merge", "merge-base",
  "merge-tree", "push", "remote", "reset", "rev-list", "rev-parse", "show", "status", "symbolic-ref", "update-ref", "worktree"]);

const OUTSIDE = "fatal: not a git repository (or any of the parent directories): .git\n";
/** The id the stand-in gives the tree of a dry merge. */
const MERGED_TREE = "0".repeat(40);
/** Who made the last commit, as `log -1 --format=%cn%n%ce` prints it. */
const COMMITTER = "t\nt@example.invalid\n";

/** One command and what it was asked: the whole of its arguments, for the error, and the repository that answers. */
type Ask = Readonly<{ repository: Repository; args: readonly string[] }>;

/** The answer of one form of command, told by how it starts; undefined leaves it to be refused. */
type Read = (ask: Ask) => string | undefined;

/**
 * A command that failed, in the shape `defaultGit` rejects with.
 * @param args the command's arguments
 * @param code git's exit status
 * @param said what git printed on each stream
 * @param said.stderr what git printed on stderr
 * @param said.stdout what git printed on stdout
 */
const failed = (args: readonly string[], code: number, { stderr = "", stdout = "" }: Readonly<{ stderr?: string; stdout?: string }> = {}): Error =>
  Object.assign(new Error(`Command failed: git ${args.join(" ")}\n${stderr}`), { code, stdout, stderr });

/**
 * The arguments from the subcommand on, after the `-c name=value` pairs before it.
 * @param args the command's arguments
 */
const commandOf = (args: readonly string[]): readonly string[] => (args[0] === "-c" ? commandOf(args.slice(2)) : args);

/**
 * Whether `args` begins with the words of `form`.
 * @param args the command's arguments
 * @param form the words, with a space between each
 */
const starts = (args: readonly string[], form: string): boolean => `${args.join(" ")} `.startsWith(`${form} `);

/**
 * Lines as git prints them, or nothing for none.
 * @param lines what git prints, one entry for each line
 */
const printed = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join("");

/** `rev-parse` over `args`: the branch of `HEAD`, a ref of `repository` that must be there, or one asked quietly. */
const revParse: Read = ({ repository, args }) => {
  if (args.join(" ") === "rev-parse --abbrev-ref HEAD") return `${repository.branch}\n`;
  if (starts(args, "rev-parse --verify --quiet") && args.length === 4) return resolved(repository, args[3], failed(args, 1));
  return args.length === 2 ? resolved(repository, args[1], unknownRevision(args, args[1])) : undefined;
};

/** `ls-remote` over `args`: the default branch of the remote `repository` holds, or one ref, which prints nothing when the remote has none. */
const lsRemote: Read = ({ repository, args }) => {
  if (args.join(" ") === "ls-remote --symref origin HEAD") return defaultBranchOf(repository);
  if (!starts(args, "ls-remote origin") || args.length !== 3) return undefined;
  const commit = commitOf(repository, args[2]);
  return commit === undefined ? "" : `${commit}\t${args[2]}\n`;
};

/**
 * Fields as git prints them with `-z`, each ended by a NUL.
 * @param fields what git prints, one entry for each field
 */
const nulEnded = (fields: readonly string[]): string => fields.map((field) => `${field}\0`).join("");

/** `diff --name-only` for `ask`: the files a merge left unmerged, or those committed beyond a base. */
const diff: Read = (ask) => {
  const { repository, args } = ask;
  if (args.join(" ") === "diff --name-only --diff-filter=U") return printed(repository.merge?.unmerged ?? []);
  if (!starts(args, "diff --name-only -z") || args.length !== 4 || !args[3].endsWith("...HEAD")) return undefined;
  needs(ask, args[3].slice(0, -"...HEAD".length));
  return nulEnded(repository.committed ?? []);
};

/** `ls-tree --name-only <ref> -- <path>` for `ask`: the path when the branch tracks it. */
const lsTree: Read = (ask) => {
  const { repository, args } = ask;
  if (!starts(args, "ls-tree --name-only") || args.length !== 5) return undefined;
  needs(ask, args[2]);
  return repository.files?.[args[4]] === undefined ? "" : `${args[4]}\n`;
};

/** `show <ref>:<path>` for `ask`: what the file holds. */
const show: Read = (ask) => {
  const { repository, args } = ask;
  const [ref, path] = (args[1] ?? "").split(":");
  if (args.length !== 2 || path === undefined) return undefined;
  needs(ask, ref);
  const text = repository.files?.[path];
  if (text === undefined) throw failed(args, 128, { stderr: `fatal: path '${path}' does not exist in '${ref}'\n` });
  return text;
};

/** `merge-tree --write-tree --name-only` for `ask`: the merged tree's id, and on a conflict exit 1 with the conflicted files after it. */
const mergeTree: Read = (ask) => {
  const { repository, args } = ask;
  if (!starts(args, "merge-tree --write-tree --name-only --no-messages") || args.length !== 6) return undefined;
  for (const name of args.slice(4)) mergeable(ask, name);
  const conflicts = repository.conflicts ?? [];
  if (conflicts.length > 0) throw failed(args, 1, { stdout: printed([MERGED_TREE, ...conflicts]) });
  return printed([MERGED_TREE]);
};

/** `merge` for `ask`: an abort, or the merge of a branch, which fails when the repository says so. */
const merge: Read = (ask) => {
  const { repository, args } = ask;
  if (args.join(" ") === "merge --abort") return "";
  if (!starts(args, "merge --no-edit") || args.length !== 3) return undefined;
  mergeable(ask, args[2]);
  if (repository.merge !== undefined) throw failed(args, 1, { stderr: "Automatic merge failed; fix conflicts and then commit the result.\n" });
  return "";
};

/** `push origin HEAD:<branch>` over `args`: taken, unless the remote `repository` stands for refuses it. */
const push: Read = ({ repository, args }) => {
  if (!starts(args, "push origin") || args.length !== 3) return undefined;
  if (repository.pushRefused !== undefined) throw failed(args, 1, { stderr: `${repository.pushRefused}\n` });
  return "";
};

/** The commands a {@link Repository} answers, by subcommand. */
const READS: Readonly<Record<string, Read>> = {
  "rev-parse": revParse, "ls-remote": lsRemote, diff, "ls-tree": lsTree, show, "merge-tree": mergeTree, merge, push,
  status: ({ repository, args }) => (args.join(" ") === "status --porcelain=v1 -uall -z" ? nulEnded(repository.status ?? []) : undefined),
  fetch: ({ args }) => (starts(args, "fetch --quiet origin") ? "" : undefined),
  log: ({ args }) => (args.join(" ") === "log -1 --format=%cn%n%ce HEAD" ? COMMITTER : undefined),
};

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
  if (repository === undefined) throw failed(args, 128, { stderr: OUTSIDE });
  const out = READS[command[0]]?.({ repository, args: command });
  if (out === undefined) throw new Error(`the git stand-in cannot answer \`git ${args.join(" ")}\` from a repository's data`);
  return out;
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
 * Throws as git does when the checkout does not have the revision `name`.
 * @param ask the command and the repository
 * @param ask.repository what the checkout holds
 * @param ask.args the command's arguments
 * @param name the revision
 */
function needs({ repository, args }: Ask, name: string): void {
  if (commitOf(repository, name) === undefined) throw unknownRevision(args, name);
}

/**
 * Throws as a merge does when the checkout does not have `name`: exit 1, the same as a conflict, with nothing on stdout.
 * @param ask the command and the repository
 * @param ask.repository what the checkout holds
 * @param ask.args the command's arguments
 * @param name what was to be merged
 */
function mergeable({ repository, args }: Ask, name: string): void {
  if (commitOf(repository, name) === undefined) throw failed(args, 1, { stderr: `merge: ${name} - not something we can merge\n` });
}

/**
 * The commit `name` stands for in `repository`, or undefined when it has no such ref.
 * @param repository what the checkout holds
 * @param name the ref as the command names it
 */
function commitOf(repository: Repository, name: string): string | undefined {
  if (name === "HEAD" || name === repository.branch || name === `refs/heads/${repository.branch}`) return repository.head;
  return repository.refs?.[name] ?? Object.values(repository.refs ?? {}).find((commit) => commit === name);
}

/**
 * The failure of a command that names a revision the checkout does not have.
 * @param args the command's arguments
 * @param name the revision
 */
const unknownRevision = (args: readonly string[], name: string): Error =>
  failed(args, 128, { stderr: `fatal: ambiguous argument '${name}': unknown revision or path not in the working tree.\n` });

/**
 * What `ls-remote --symref origin HEAD` prints: the default branch, then the commit it is at; undefined when the data names no default branch.
 * @param repository what the remote holds
 */
function defaultBranchOf(repository: Repository): string | undefined {
  if (repository.base === undefined) return undefined;
  const commit = commitOf(repository, `refs/heads/${repository.base}`);
  return `ref: refs/heads/${repository.base}\tHEAD\n${commit === undefined ? "" : `${commit}\tHEAD\n`}`;
}
