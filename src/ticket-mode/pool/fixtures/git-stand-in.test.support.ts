/**
 * The git a pool test is given: no program is started. With no repository named it answers as git does in a folder that is no repository, which is what
 * the pool's tests met when they were given none and the real git ran in their temporary folders. A test that needs an answer names a
 * {@link Repository} as data. A command it does not know is refused by name, never answered with nothing. `git-stand-in.e2e.test.ts` holds it to real git.
 */
import type { Git } from "../../worktree-ready/index.types.ts";
import type { Ask, FailureOutput, Read, Repository, RepositoryAt } from "./git-stand-in.test.support.types.ts";

/** Every git subcommand the board's code runs. Any other is a mistake in the code or a gap here, and is refused. */
const KNOWN = new Set(["add", "cat-file", "check-ignore", "checkout", "clone", "config", "diff", "fetch", "init", "log", "ls-remote", "ls-tree", "merge", "merge-base",
  "merge-tree", "push", "remote", "reset", "rev-list", "rev-parse", "show", "status", "symbolic-ref", "update-ref", "worktree"]);

const OUTSIDE = "fatal: not a git repository (or any of the parent directories): .git\n";
/** The id the stand-in gives the tree of a dry merge. */
const MERGED_TREE = "0".repeat(40);
/** Who made the last commit, as `log -1 --format=%cn%n%ce` prints it. */
const COMMITTER = "t\nt@example.invalid\n";

/**
 * A command that failed, in the shape `defaultGit` rejects with.
 * @param commandArguments the command's arguments
 * @param code git's exit status
 * @param said what git printed on each stream
 * @param said.stderr what git printed on stderr
 * @param said.stdout what git printed on stdout
 */
const failed = (commandArguments: readonly string[], code: number, { stderr = "", stdout = "" }: FailureOutput = {}): Error =>
  Object.assign(new Error(`Command failed: git ${commandArguments.join(" ")}\n${stderr}`), { code, stdout, stderr });

/**
 * The arguments from the subcommand on, after the `-c name=value` pairs before it.
 * @param commandArguments the command's arguments
 */
const commandOf = (commandArguments: readonly string[]): readonly string[] => (commandArguments[0] === "-c" ? commandOf(commandArguments.slice(2)) : commandArguments);

/**
 * Whether `commandArguments` begins with the words of `form`.
 * @param commandArguments the command's arguments
 * @param form the words, with a space between each
 */
const hasForm = (commandArguments: readonly string[], form: string): boolean => `${commandArguments.join(" ")} `.startsWith(`${form} `);

/**
 * Lines as git prints them, or nothing for none.
 * @param lines what git prints, one entry for each line
 */
const printed = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join("");

/** `rev-parse` over `commandArguments`: the branch of `HEAD`, a ref of `repository` that must be there, or one asked quietly. */
const revParse: Read = ({ repository, commandArguments }) => {
  if (commandArguments.join(" ") === "rev-parse --abbrev-ref HEAD") return `${repository.branch}\n`;
  if (hasForm(commandArguments, "rev-parse --verify --quiet") && commandArguments.length === 4) return resolved(repository, commandArguments[3], failed(commandArguments, 1));
  return commandArguments.length === 2 ? resolved(repository, commandArguments[1], unknownRevision(commandArguments, commandArguments[1])) : undefined;
};

/** `ls-remote` over `commandArguments`: the default branch of the remote `repository` holds, or one ref, which prints nothing when the remote has none. */
const lsRemote: Read = ({ repository, commandArguments }) => {
  if (commandArguments.join(" ") === "ls-remote --symref origin HEAD") return defaultBranchOf(repository);
  if (!hasForm(commandArguments, "ls-remote origin") || commandArguments.length !== 3) return undefined;
  const commit = commitOf(repository, commandArguments[2]);
  return commit === undefined ? "" : `${commit}\t${commandArguments[2]}\n`;
};

/**
 * Fields as git prints them with `-z`, each ended by a NUL.
 * @param fields what git prints, one entry for each field
 */
const nulEnded = (fields: readonly string[]): string => fields.map((field) => `${field}\0`).join("");

/** `diff --name-only` for `ask`: the files a merge left unmerged, or those committed beyond a base. */
const diff: Read = (ask) => {
  const { repository, commandArguments } = ask;
  if (commandArguments.join(" ") === "diff --name-only --diff-filter=U") return printed(repository.merge?.unmerged ?? []);
  if (!hasForm(commandArguments, "diff --name-only -z") || commandArguments.length !== 4 || !commandArguments[3].endsWith("...HEAD")) return undefined;
  needs(ask, commandArguments[3].slice(0, -"...HEAD".length));
  return nulEnded(repository.committed ?? []);
};

/** `ls-tree --name-only <ref> -- <path>` for `ask`: the path when the branch tracks it. */
const lsTree: Read = (ask) => {
  const { repository, commandArguments } = ask;
  if (!hasForm(commandArguments, "ls-tree --name-only") || commandArguments.length !== 5) return undefined;
  needs(ask, commandArguments[2]);
  return repository.files?.[commandArguments[4]] === undefined ? "" : `${commandArguments[4]}\n`;
};

/** `show <ref>:<path>` for `ask`: what the file holds. */
const show: Read = (ask) => {
  const { repository, commandArguments } = ask;
  const [ref, path] = (commandArguments[1] ?? "").split(":", 2);
  if (path === undefined || commandArguments.length !== 2) return undefined;
  needs(ask, ref);
  const text = repository.files?.[path];
  if (text === undefined) throw failed(commandArguments, 128, { stderr: `fatal: path '${path}' does not exist in '${ref}'\n` });
  return text;
};

/** `merge-tree --write-tree --name-only` for `ask`: the merged tree's id, and on a conflict exit 1 with the conflicted files after it. */
const mergeTree: Read = (ask) => {
  const { repository, commandArguments } = ask;
  if (!hasForm(commandArguments, "merge-tree --write-tree --name-only --no-messages") || commandArguments.length !== 6) return undefined;
  for (const name of commandArguments.slice(4)) mergeable(ask, name);
  const conflicts = repository.conflicts ?? [];
  if (conflicts.length > 0) throw failed(commandArguments, 1, { stdout: printed([MERGED_TREE, ...conflicts]) });
  return printed([MERGED_TREE]);
};

/** `merge` for `ask`: an abort, or the merge of a branch, which fails when the repository says so. */
const merge: Read = (ask) => {
  const { repository, commandArguments } = ask;
  if (commandArguments.join(" ") === "merge --abort") return "";
  if (!hasForm(commandArguments, "merge --no-edit") || commandArguments.length !== 3) return undefined;
  mergeable(ask, commandArguments[2]);
  if (repository.merge !== undefined) throw failed(commandArguments, 1, { stderr: "Automatic merge failed; fix conflicts and then commit the result.\n" });
  return "";
};

/** `push origin HEAD:<branch>` over `commandArguments`: taken, unless the remote `repository` stands for refuses it. */
const push: Read = ({ repository, commandArguments }) => {
  if (!hasForm(commandArguments, "push origin") || commandArguments.length !== 3) return undefined;
  if (repository.pushRefused !== undefined) throw failed(commandArguments, 1, { stderr: `${repository.pushRefused}\n` });
  return "";
};

/** The commands a {@link Repository} answers, by subcommand. */
const READS: Readonly<Record<string, Read>> = {
  "rev-parse": revParse, "ls-remote": lsRemote, diff, "ls-tree": lsTree, show, "merge-tree": mergeTree, merge, push,
  status: ({ repository, commandArguments }) => (commandArguments.join(" ") === "status --porcelain=v1 -uall -z" ? nulEnded(repository.status ?? []) : undefined),
  fetch: ({ commandArguments }) => (hasForm(commandArguments, "fetch --quiet origin") ? "" : undefined),
  log: ({ commandArguments }) => (commandArguments.join(" ") === "log -1 --format=%cn%n%ce HEAD" ? COMMITTER : undefined),
};

/**
 * A `git` that starts nothing. It resolves a little later, as a real read does, so a caller that does not wait for it is still caught out.
 * @param repositoryAt what the checkout in a folder holds, or undefined for a folder that is no repository (every folder, by default)
 */
export const gitStandIn = (repositoryAt: RepositoryAt = () => undefined): Git => async (cwd, commandArguments) => {
  await new Promise((resolve) => setTimeout(resolve, 1));
  return answer(commandArguments, repositoryAt(cwd));
};

/**
 * What the stand-in answers to `commandArguments` for `repository`, or throws as git would.
 * @param commandArguments the command's arguments
 * @param repository what the checkout holds, or undefined outside a repository
 */
function answer(commandArguments: readonly string[], repository: Repository | undefined): string {
  const command = commandOf(commandArguments);
  if (!KNOWN.has(command[0])) throw new Error(`the git stand-in does not know \`git ${commandArguments.join(" ")}\``);
  if (repository === undefined) throw failed(commandArguments, 128, { stderr: OUTSIDE });
  const out = READS[command[0]]?.({ repository, commandArguments: command });
  if (out === undefined) throw new Error(`the git stand-in cannot answer \`git ${commandArguments.join(" ")}\` from a repository's data`);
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
 * @param ask.commandArguments the command's arguments
 * @param name the revision
 */
function needs({ repository, commandArguments }: Ask, name: string): void {
  if (commitOf(repository, name) === undefined) throw unknownRevision(commandArguments, name);
}

/**
 * Throws as a merge does when the checkout does not have `name`: exit 1, the same as a conflict, with nothing on stdout.
 * @param ask the command and the repository
 * @param ask.repository what the checkout holds
 * @param ask.commandArguments the command's arguments
 * @param name what was to be merged
 */
function mergeable({ repository, commandArguments }: Ask, name: string): void {
  if (commitOf(repository, name) === undefined) throw failed(commandArguments, 1, { stderr: `merge: ${name} - not something we can merge\n` });
}

/**
 * The commit `name` stands for in `repository`, or undefined when it has no such ref.
 * @param repository what the checkout holds
 * @param name the ref as the command names it
 */
function commitOf(repository: Repository, name: string): string | undefined {
  if (["HEAD", repository.branch, `refs/heads/${repository.branch}`].includes(name)) return repository.head;
  return repository.refs?.[name] ?? Object.values(repository.refs ?? {}).find((commit) => commit === name);
}

/**
 * The failure of a command that names a revision the checkout does not have.
 * @param commandArguments the command's arguments
 * @param name the revision
 */
const unknownRevision = (commandArguments: readonly string[], name: string): Error =>
  failed(commandArguments, 128, { stderr: `fatal: ambiguous argument '${name}': unknown revision or path not in the working tree.\n` });

/**
 * What `ls-remote --symref origin HEAD` prints: the default branch, then the commit it is at; undefined when the data names no default branch.
 * @param repository what the remote holds
 */
function defaultBranchOf(repository: Repository): string | undefined {
  if (repository.base === undefined) return undefined;
  const commit = commitOf(repository, `refs/heads/${repository.base}`);
  return `ref: refs/heads/${repository.base}\tHEAD\n${commit === undefined ? "" : `${commit}\tHEAD\n`}`;
}
