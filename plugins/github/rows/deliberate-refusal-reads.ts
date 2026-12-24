import type { RowsRun as Run } from "../../../src/plugins/contracts/code-host-rows.ts";

const RAW = ["-H", "Accept: application/vnd.github.raw"];

/**
 * The pull request, as REST records it: state, author, head (sha, ref, repository), base, labels and body. It takes the caller's `run`, so the call and its identity stay the caller's, and returns the raw text or throws as `run` throws.
 * @param repo the repository as `owner/name`
 * @param number the pull request's number
 * @param run the caller's `gh` runner
 */
export const pullTextOf = (repo: string, number: number | string, run: Run): string => run(["api", `repos/${repo}/pulls/${number}`]);

/**
 * The branch `branch` of `repo`, as the ref API names its tip: what a head GitHub recorded is compared with. It takes the caller's `run`, so the call and its identity stay the caller's, and returns the raw text or throws as `run` throws.
 * @param repo the repository as `owner/name`
 * @param branch the branch's name
 * @param run the caller's `gh` runner
 */
export const branchRefTextOf = (repo: string, branch: string, run: Run): string => run(["api", `repos/${repo}/git/ref/heads/${branch}`]);

/**
 * The filenames this pull request ADDED, one per line. It takes the caller's `run`, so the call and its identity stay the caller's, and returns the raw text or throws as `run` throws.
 * @param repo the repository as `owner/name`
 * @param number the pull request's number
 * @param run the caller's `gh` runner
 */
export const addedFilesTextOf = (repo: string, number: number | string, run: Run): string =>
  run(["api", "--paginate", `repos/${repo}/pulls/${number}/files`, "--jq", '.[] | select(.status == "added") | .filename']);

/**
 * `path` of `repo` as commit `ref` holds it, raw: the acceptance file as the pull request's head left it. It takes the caller's `run`, so the call and its identity stay the caller's, and returns the raw text or throws as `run` throws.
 * @param repo the repository as `owner/name`
 * @param file the file to read
 * @param file.path the file's path in the repository
 * @param file.ref the commit to read the file at
 * @param run the caller's `gh` runner
 */
export const fileAtTextOf = (repo: string, { path, ref }: { path: string; ref: string }, run: Run): string =>
  run(["api", ...RAW, `repos/${repo}/contents/${path}?ref=${ref}`]);

/**
 * `path` of `repo` as its default branch holds it, raw: a consumer's declaration. It takes the caller's `run`, so the call and its identity stay the caller's, and returns the raw text or throws as `run` throws.
 * @param repo the repository as `owner/name`
 * @param path the file's path in the repository
 * @param run the caller's `gh` runner
 */
export const defaultBranchFileTextOf = (repo: string, path: string, run: Run): string =>
  run(["api", ...RAW, `repos/${repo}/contents/${path}`]);
