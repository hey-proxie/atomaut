/** The ledger key of a request, written and read. */
import type { RequestKeyParts } from "./request-key.types.ts";

const KEY_PATTERN = /^request:([^#\s]+)#(\d+)$/;
const KEY_PREFIX = "request:";

/**
 * Returns null for any key that is not a request's
 * @param key the ledger key to read, such as `request:owner/repo#12`
 */
export function parseRequestKey(key: string): RequestKeyParts | null {
  const match = KEY_PATTERN.exec(key);
  return match ? { repo: match[1], number: Number(match[2]) } : null;
}

/**
 * Returns the stable identity of the thing, as the design spells it
 * @param repository the repository, as `owner/name`
 * @param number the issue or pull request number
 */
export function requestKey(repository: string, number: number): string {
  return `${KEY_PREFIX}${repository}#${number}`;
}
