/**
 * The repositories the tick reads pull requests and merges from, and the epoch of an ISO date, which the reads of several modules in this folder share.
 */
import { scopesOf } from "../vocabulary.ts";
import { repoNow as repositoryNow } from "../reads/read-memo-and-exit.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";

export const epochOrNull = (iso: unknown): number | null => {
  const at = Date.parse(String(iso));
  return Number.isFinite(at) ? at : null;
};

/** #3479: the keys of the repositories the project declares for code, the first's empty key left out. */
export const declaredRepoKeys = (): Set<string> => new Set(homeProjectDeclaration().code.map((entry) => entry.key).filter((key) => key !== ""));

/**
 * Every repository the tick reads pull requests for (#4047): the project's own, then each keyed code repository the declaration lists.
 * The org's work lands in all of them (a row's code merges in `agent-org`), so its last merge is the latest of them.
 */
export const mergeRepositories = (): string[] => [repositoryNow(), ...scopesOf([homeProjectDeclaration()]).flatMap((scope) => (scope.key === "" || scope.code === null ? [] : [scope.code.repo]))];
