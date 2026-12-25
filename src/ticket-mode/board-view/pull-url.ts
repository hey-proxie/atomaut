// @ts-check
import type { PullRepositoryNumber } from "./pull-url.types.ts";
/**
 * The repository and number of a GitHub pull request, from its URL's `/<owner>/<repo>/pull/<n>`, or null for any other URL. PURE.
 * @param url the pull request's address
 */
export function parsePull(url: string): PullRepositoryNumber | null {
  const match = /^https:\/\/github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)\/?$/.exec(url);
  return match === null ? null : { repo: match[1], number: match[2] };
}

/** The `owner/name` of the pull request at `url`, or null for any other URL. PURE. */
export function repositorySlugOf(url: string): string | null {
  return /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/\d+/.exec(url)?.[1] ?? null;
}

/** Whether `a` and `b` address the same pull request, by {@link canonicalPull}. The same repository under another name (a transfer) is another address. PURE. */
export const isSamePull = (a: string, b: string): boolean => a === b || canonicalPull(a) === canonicalPull(b);

/**
 * A GitHub pull request's address in one form, `https://github.com/<owner>/<repo>/pull/<n>`: the owner and the repository lower-cased (GitHub reads them without case), and a trailing `/`, a `#…` or `?…` and a `/files`-style tail dropped.
 * An address that is no GitHub pull request is returned as it is. `url` is the address. PURE.
 */
export function canonicalPull(url: string): string {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:[/?#].*)?$/.exec(url);
  return match === null ? url : `https://github.com/${match[1].toLowerCase()}/${match[2].toLowerCase()}/pull/${match[3]}`;
}
