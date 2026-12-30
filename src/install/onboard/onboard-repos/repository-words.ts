/** How the picker compares, splits and counts repositories' names. */

/** Whether `a` and `b` are the same name, whatever their case. */
export const isSame = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** `count` repositories, in words. */
export const repositoryCount = (count: number): string => `${count} ${count === 1 ? "repository" : "repositories"}`;

/**
 * The owner of `owner/name`.
 * @param fullName the repository's `owner/name`
 */
export const ownerOf = (fullName: string): string => fullName.slice(0, fullName.indexOf("/"));
