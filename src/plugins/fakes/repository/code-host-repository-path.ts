// @ts-check
/**
 * The fake code host's read of one path of a repository (code host contract 4.5, A11-505).
 *
 * FOR TESTS. A test seeds what a path answers under `owner/name@ref:path` (`repositoryPathKey`; the ref is empty for the default branch, and the path empty for the root), and reads each call in `asked`. A path seeded `null` is one the host
 * cannot be asked about. A path given no answer is `missing`, as GitHub answers a 404: the fake holds only what a test gave it.
 */
import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { FakeRepositoryPaths } from "./code-host-repository-path.types.ts";

/** The key the answer for `path` of `repository` at `ref` is seeded under: `owner/name@ref:path`, with an empty ref for the default branch. PURE. */
export const repositoryPathKey = (repository: string, path: string, ref = ""): string => `${repository}@${ref}:${path}`;

/** The read of contract 4.5 over what a test seeded in `state`, each call recorded in `state.asked` and in the fake's `calls`. */
export function repositoryPathsOf(state: FakeRepositoryPaths, calls: string[]): Required<Pick<CodeHost, "readRepoPath">> {
  return {
    async readRepoPath(repository, path, ref) {
      const key = repositoryPathKey(repository, path, ref);
      calls.push(`readRepoPath ${key}`);
      state.asked.push({ repository, path, ref });
      return state.answers.has(key) ? state.answers.get(key) ?? null : { repository, path, ref: ref ?? null, kind: "missing" };
    },
  };
}
