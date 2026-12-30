// @ts-check
/** What the code host's answers make of an organisation: which owners are one, their lists as one reading, and why it could not be read. */
import type { HostRepository, RepositoryListing } from "../../../plugins/contracts/code-host/repository-picking.types.ts";
import type { OrgReading } from "../org-repos.types.ts";

export const isSame = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** How a reading that a rate limit stopped starts, so the doctor's row tells it from one a person has to mend. */
const RATE_LIMITED = "rate limited, retry after ";

/**
 * Whether the reason a reading gave is a rate limit, which passes by itself.
 * @param unreadable why the organisation could not be read
 */
export const isRateLimited = (unreadable: string): boolean => unreadable.startsWith(RATE_LIMITED);

/**
 * The organisation from its owners' lists, `null` where a list could not be read: unreadable naming the first such owner.
 * @param owners the owners of the machine's clones, in order
 * @param lists the repositories of each owner, in the order of `owners`, or null where they could not be read
 */
export function organisationFrom(owners: readonly string[], lists: readonly (readonly HostRepository[] | null)[]): OrgReading {
  const failed = owners.find((_owner, at) => lists[at] === null);
  return failed === undefined ? { repositories: lists.flatMap((list) => (list === null ? [] : list)) } : { unreadable: `the repositories of ${failed} could not be listed` };
}

/**
 * The organisation from what `listRepositories` answered of its owners: unreadable for the first one it could not list, with its reason.
 * @param owners the owners of the machine's clones, in order
 * @param listings the answer for each owner, in the order of `owners`
 */
export function organisationListed(owners: readonly string[], listings: readonly RepositoryListing[]): OrgReading {
  const at = listings.findIndex((listed) => !Array.isArray(listed));
  if (at !== -1) return { unreadable: unlistedWords(owners[at], listings[at] as Exclude<RepositoryListing, readonly HostRepository[]>) };
  return { repositories: (listings as readonly (readonly HostRepository[])[]).flat() };
}

/** Why the repositories of `owner` were not `listed`, as the reading says it. */
const unlistedWords = (owner: string, listed: Exclude<RepositoryListing, readonly HostRepository[]>): string =>
  "rateLimitedUntil" in listed ? `${RATE_LIMITED}${listed.rateLimitedUntil}` : `the repositories of ${owner} could not be listed: ${listed.unreadable}`;

/**
 * The owners the repositories `fullNames` make an organisation of. An owner of a single one is one only when it is the only owner: a clone of a person's fork beside the organisation's own does not make the person's account an organisation whose every
 * repository the board would clone.
 * @param fullNames the `owner/name` of each clone, in the order the clones are listed
 */
export function organisationsAmong(fullNames: readonly string[]): readonly string[] {
  const owners = fullNames.map((fullName) => fullName.split("/", 1)[0]);
  const once = owners.filter((owner, at) => owners.findIndex((other) => isSame(other, owner)) === at);
  const clonesOf = (owner: string): number => owners.filter((other) => isSame(other, owner)).length;
  const several = once.filter((owner) => clonesOf(owner) > 1);
  return once.length > 1 && several.length > 0 ? several : once;
}
