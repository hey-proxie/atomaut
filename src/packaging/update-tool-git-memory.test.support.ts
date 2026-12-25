/**
 * The git `update-tool.ts` asks of the tool's checkout, held as plain data: the tags and the files of each, what has been fetched, and where HEAD is.
 * It refuses a command it does not know, by name. `tick-survives-a-renamed-program.e2e.test.ts` holds it to real git, case by case.
 */

export type ToolRepository = {
  /** every release the origin has, and the tracked files of each */
  releases: Record<string, string[]>;
  /** the tags the checkout already holds */
  fetched: string[];
  /** the tag HEAD is detached at */
  head: string;
  /** the porcelain lines of tracked files that are modified */
  modified?: string[];
};

export type ToolGit = (args: string[]) => string;

/**
 * A commit id that stands for a release: the same release, the same id.
 * @param tag the release's tag
 */
export const shaOf = (tag: string): string => Buffer.from(tag).toString("hex").padEnd(40, "0").slice(0, 40);

/**
 * The checkout's git, over `repository`, which `fetch` and `checkout` change.
 * @param repository the releases, the fetched tags and HEAD
 */
export function memoryToolGit(repository: ToolRepository): ToolGit {
  return (args) => {
    const answer = ANSWERS[args[0]!]?.(repository, args);
    if (answer === undefined) throw new Error(`the stand-in git does not know: git ${args.join(" ")}`);
    return answer;
  };
}

type Answer = (repository: ToolRepository, args: string[]) => string | undefined;

const lines = (values: readonly string[]) => values.map((value) => `${value}\n`).join("");

const ANSWERS: Record<string, Answer> = {
  tag: (repository, args) => (args.join(" ") === "tag --list" ? lines([...repository.fetched].sort()) : undefined),
  status: (repository, args) => (args.join(" ") === "status --porcelain --untracked-files=no" ? lines(repository.modified ?? []) : undefined),
  fetch: fetched,
  "rev-parse": (repository, args) => `${shaOf(releaseAt(repository, args[1]!))}\n`,
  "ls-tree": listed,
  checkout: checkedOut,
};

function fetched(repository: ToolRepository, args: string[]): string | undefined {
  if (args.join(" ") !== "fetch --force --tags --quiet origin") return undefined;
  Object.assign(repository, { fetched: Object.keys(repository.releases) });
  return "";
}

function listed(repository: ToolRepository, args: string[]): string | undefined {
  const [, ...rest] = args;
  if (rest[0] === "-r" && rest[1] === "--name-only") return lines([...repository.releases[releaseAt(repository, rest[2]!)]!].sort());
  if (rest[0] !== "--name-only" || rest[2] !== "--") return undefined;
  return lines(repository.releases[releaseAt(repository, rest[1]!)]!.filter((file) => file === rest[3]));
}

function releaseAt(repository: ToolRepository, ref: string): string {
  const tag = ref === "HEAD" ? repository.head : ref.replace(/^refs\/tags\//, "");
  if (tag !== repository.head && !repository.fetched.includes(tag)) throw new Error(`fatal: ambiguous argument '${ref}': unknown revision`);
  return tag;
}

function checkedOut(repository: ToolRepository, args: string[]): string | undefined {
  if (args[1] !== "--detach" || args[3] !== "--quiet") return undefined;
  Object.assign(repository, { head: releaseAt(repository, args[2]!) });
  return "";
}
