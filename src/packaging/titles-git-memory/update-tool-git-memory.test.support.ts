/**
 * The git `update-tool.ts` asks of the tool's checkout, held as plain data: the tags and the files of each, what has been fetched, and where HEAD is.
 * It refuses a command it does not know, by name. `tick-survives-a-renamed-program.e2e.test.ts` holds it to real git, case by case.
 */
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { ToolAnswer, ToolGit, ToolRepository } from "./update-tool-git-memory.test.support.types.ts";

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
  return (arguments_) => {
    const answer = ANSWERS[arguments_[0]!]?.(repository, arguments_);
    if (answer === undefined) throw new Error(`the stand-in git does not know: git ${arguments_.join(" ")}`);
    return answer;
  };
}

const lines = (values: readonly string[]) => values.map((value) => `${value}\n`).join("");

const ANSWERS: Record<string, ToolAnswer> = {
  tag: (repository, arguments_) => (arguments_.join(" ") === "tag --list" ? lines([...repository.fetched].toSorted(compareCodeUnits)) : undefined),
  status: (repository, arguments_) => (arguments_.join(" ") === "status --porcelain --untracked-files=no" ? lines(repository.modified ?? []) : undefined),
  fetch: fetched,
  "rev-parse": (repository, arguments_) => `${shaOf(releaseAt(repository, arguments_[1]!))}\n`,
  "ls-tree": listed,
  checkout: checkedOut,
};

function fetched(repository: ToolRepository, arguments_: string[]): string | undefined {
  if (arguments_.join(" ") !== "fetch --force --tags --quiet origin") return undefined;
  Object.assign(repository, { fetched: Object.keys(repository.releases) });
  return "";
}

function listed(repository: ToolRepository, arguments_: string[]): string | undefined {
  const [, ...rest] = arguments_;
  if (rest[0] === "-r" && rest[1] === "--name-only") return lines([...repository.releases[releaseAt(repository, rest[2]!)]!].toSorted(compareCodeUnits));
  if (rest[0] !== "--name-only" || rest[2] !== "--") return undefined;
  return lines(repository.releases[releaseAt(repository, rest[1]!)]!.filter((file) => file === rest[3]));
}

function releaseAt(repository: ToolRepository, ref: string): string {
  const tag = ref === "HEAD" ? repository.head : ref.replace(/^refs\/tags\//, "");
  if (tag !== repository.head && !repository.fetched.includes(tag)) throw new Error(`fatal: ambiguous argument '${ref}': unknown revision`);
  return tag;
}

function checkedOut(repository: ToolRepository, arguments_: string[]): string | undefined {
  if (arguments_[1] !== "--detach" || arguments_[3] !== "--quiet") return undefined;
  Object.assign(repository, { head: releaseAt(repository, arguments_[2]!) });
  return "";
}
