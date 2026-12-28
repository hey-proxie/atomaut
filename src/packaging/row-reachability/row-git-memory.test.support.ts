/**
 * Test support: the git calls `row-reachability.ts` asks of a repository, answered from one held in memory with a `main`, its `origin/main` and branches off it. `row-git-memory.e2e.test.ts` runs
 * one list of cases against this and git. It starts no program. A call it does not know is refused by name.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { differing, MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { BranchWrite, CommandAnswer } from "./row-git-memory.test.support.types.ts";

/** The repository `syntheticRepository` builds with git: `docs/guide.md` and `elsewhere.mjs` on `main`, published as `origin/main`. */
export function memoryRows() {
  const repository = new MemoryRepository(temporaryDirectory("row-git-memory-"));
  write(repository, "docs/guide.md", "one\n");
  write(repository, "elsewhere.mjs", "export const a = 1;\n");
  repository.commit("base");
  const publish = () => void repository.refs.set("origin/main", repository.resolve("main"));
  publish();
  return { repository, publish, run: rowGit(repository) };
}

type Rows = ReturnType<typeof memoryRows>;

function write(repository: MemoryRepository, file: string, text: string): void {
  mkdirSync(dirname(join(repository.dir, file)), { recursive: true });
  writeFileSync(join(repository.dir, file), text);
}

/** A branch `name` off `origin/main` in `rows` that writes `text` to `path`, left unmerged, with `main` checked out again. */
export function branchWith(rows: Rows, name: string, { path, text = "changed\n" }: BranchWrite): void {
  rows.repository.branch(name, "origin/main");
  commitTo(rows, path, text);
  rows.repository.checkout("main");
}

/** Writes `text` to `file` and commits it on the branch of the `repository` of `rows` that is checked out. */
export function commitTo({ repository }: Rows, file: string, text: string): void {
  write(repository, file, text);
  repository.commit(`write ${file}`);
}

/** git's refusal, with its exit `status`. */
const failure = (status: number): Error => Object.assign(new Error(`fatal: exit ${status}`), { status });

const unknown = (arguments_: readonly string[]): Error => new Error(`the stand-in git does not answer \`git ${arguments_.join(" ")}\``);

/** The answer of each call by the words it begins with, each taking what follows them. */
const COMMANDS: [string, CommandAnswer][] = [
  ["rev-parse --verify --quiet", (repository, [rev]) => `${read(repository, rev!, 1)}\n`],
  ["cat-file -e", existence],
  ["grep -q -F -e", search],
  ["diff --numstat", numstat],
];

const rowGit = (repository: MemoryRepository) => (arguments_: string[]): string => {
  const line = arguments_.join(" ");
  const found = COMMANDS.find(([words]) => line.startsWith(`${words} `));
  if (found === undefined) throw unknown(arguments_);
  const [words, command] = found;
  return command(repository, arguments_.slice(words.split(" ").length));
};

/** The paths of `paths` that are `path` or under it, a folder being named with its `/`. */
const under = (paths: Iterable<string>, path: string): string[] => [...paths].filter((file) => file === path || (path.endsWith("/") && file.startsWith(path)));

/** `cat-file -e <rev>:<path>`, the `object` asked of `repository`: exit 128 for a missing path and a missing revision alike. */
function existence(repository: MemoryRepository, [object]: readonly string[]): string {
  const [rev, path] = object!.split(":") as [string, string];
  const files = repository.files(read(repository, rev, 128));
  if (under(files.keys(), path).length === 0) throw failure(128);
  return "";
}

/** The commit `rev` names in `repository`, failing with `status` when it names none. */
function read(repository: MemoryRepository, rev: string, status: number): string {
  try {
    return repository.resolve(rev);
  } catch {
    throw failure(status);
  }
}

/** `grep -q -F -e <text> <rev>`, the `text` and `rev` asked of `repository`: exit 1 for no match, 128 for a revision that cannot be read. */
function search(repository: MemoryRepository, [text, rev]: readonly string[]): string {
  const files = repository.files(read(repository, rev!, 128));
  if (files.values().every((content) => !content.includes(text!))) throw failure(1);
  return "";
}

/** `diff --numstat`, whose `rest` is `<a>...<b> -- <path>` or `<a> <b> -- <path>`, in `repository`: one line for each file under the path that differs. */
function numstat(repository: MemoryRepository, rest: readonly string[]): string {
  const [ranges, [path]] = [rest.slice(0, rest.indexOf("--")), rest.slice(rest.indexOf("--") + 1)];
  const [one, other] = ranges.length === 1 ? sinceMergeBase(repository, ranges[0]!) : ranges as [string, string];
  const changed = differing(repository.files(read(repository, one, 128)), repository.files(read(repository, other!, 128)));
  return under(changed, path!).map((file) => `1\t1\t${file}\n`).join("");
}

function sinceMergeBase(repository: MemoryRepository, range: string): [string, string] {
  const [one, other] = range.split("...") as [string, string];
  return [repository.mergeBase(read(repository, one, 128), read(repository, other, 128)), other];
}
