/**
 * The repository a pull request opens in when that is not this tree's, as `--repo` or the Regions of the rows it closes say (agent-org#753).
 */
import { closesReferences, extractClosesDeclaration } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import type { ClosesReference } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { defaultGit } from "../git-and-row-reads.ts";
import { flagAfter } from "../invocation-arguments.ts";
import { remoteSlugOf } from "../region-and-claim-checks/checkout-repository.ts";
import { repositoryOfEntry, rowBodyOrWhy } from "../region-and-claim-checks/closed-row-regions.ts";
import type { DeclaredRepositoryReads, EntryRepositoryReads, OtherRepositoryDependencies, RegionRepositoryReads, RowRepositoryReads } from "./other-repository.types.ts";

/**
 * agent-org#753: THE REPOSITORY A PULL REQUEST OPENS IN WHEN IT IS NOT THIS TREE'S, or null when it is (or when nothing can say). The one
 * single repository the Regions of the rows the body closes name -- `atomaut:src/x.ts` is the declared repository keyed `agent-org`, a bare
 * path is the row's stated repository or else the project's first -- or an explicit `--repo`, which outranks it. Compared with the repository
 * this tree's `origin` is; `Closes: none`, a row that cannot be read or has no Region, and Regions spread over several repositories name none,
 * and the tree's own `origin/<head>` is read as ever. OFF when no `branchHead` is wired, which is every direct caller of `main` (the entry block wires it).
 * An origin that cannot be read proves nothing about the tree, so the target repository is asked about the branch.
 * @param dependencies the operation, the args and the row body the repository is worked out from, and the readers it asks
 * @param dependencies.mode the operation, `create` or `edit`
 * @param dependencies.rest the args handed to `gh pr <mode>`
 * @param dependencies.body the row body whose Regions name the repository
 * @param dependencies.git runs one git command
 * @param dependencies.rowBody reads a row's body from GitHub
 * @param dependencies.rootFiles the repository's root files, when a test injects them
 * @param dependencies.code the project's code repositories
 * @param dependencies.branchHead reads a branch's commit in a repository
 */
export function otherRepositoryOf({ mode, rest, body, git = defaultGit, rowBody, rootFiles, code, branchHead }: OtherRepositoryDependencies): string | null {
  if (mode !== "create" || !branchHead || flagAfter(rest, "--head") === null) return null;
  const target = flagAfter(rest, "--repo") ?? (rowBody ? regionRepository(body, { rowBody, rootFiles, code }) : null);
  if (target === null) return null;
  const slug = remoteSlugOf(git);
  return slug !== undefined && slug.toLowerCase() === target.toLowerCase() ? null : target;
}

/**
 * agent-org#753: the ONE repository the Regions of the rows a body closes are written against, or null. Pure over `rowBody`.
 * An unread row is refused by `regionStep`, in its own words, not here.
 * @param body the pull request body
 * @param dependencies the reader of a row's body and the project's code repositories
 * @param dependencies.rowBody reads a row's body from GitHub
 * @param dependencies.rootFiles the repository's root files, when a test injects them
 * @param dependencies.code the project's code repositories
 */
function regionRepository(body: string, { rowBody, rootFiles, code = homeProjectDeclaration().code }: RegionRepositoryReads): string | null {
  const closes = extractClosesDeclaration(body);
  if (closes.kind !== "closes") return null;
  const repositories = new Set<string>();
  for (const reference of closesReferences(closes)) {
    if (!addRowRepositories(reference, { rowBody, rootFiles, code }, repositories)) return null;
  }
  return repositories.size === 1 ? [...repositories][0] : null;
}

function addRowRepositories(reference: ClosesReference, { rowBody, rootFiles, code }: RowRepositoryReads, repositories: Set<string>): boolean {
  const read = rowBodyOrWhy(reference, rowBody);
  if ("why" in read) return false;
  const declared = declaredRegionFiles(read.text, rootFiles ? { rootFiles } : undefined);
  if (declared === null) return false;
  const repos = repositoriesOfDeclared({ declared, text: read.text, code });
  if (repos === null) return false;
  for (const repository of repos) repositories.add(repository);
  return true;
}

function repositoriesOfDeclared({ declared, text, code }: DeclaredRepositoryReads): string[] | null {
  const repositories: string[] = [];
  for (const entry of declared) {
    if (!addRepositoryOf({ entry, text, code }, repositories)) return null;
  }
  return repositories;
}

function addRepositoryOf({ entry, text, code }: EntryRepositoryReads, repositories: string[]): boolean {
  const repository = repositoryOfEntry(entry, text, code);
  if (repository === undefined) return false;
  repositories.push(repository);
  return true;
}
