import type { PullAddressParts } from "../../index.types.ts";

/**
 * The owner, repository and number of a GitHub pull request's web address, or null for any other address.
 * @param url the address to read
 */
export function pullOf(url: string): PullAddressParts | null {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/.exec(url);
  return match === null ? null : { owner: match[1], repo: match[2], number: Number(match[3]) };
}
