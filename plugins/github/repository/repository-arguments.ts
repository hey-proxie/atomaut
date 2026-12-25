/** This file imports nothing, on purpose: the install commands load it, and they must not load the project declaration. */
/**
 * The arguments of `gh repo view <repo>`, which the person's own login runs to read a repository: it exits 0 when the login can read it. The list names no program: the caller runs it through its own `gh` seam.
 * @param repository the repository, as `owner/name`
 */
export const repositoryViewArguments = (repository: string): string[] => ["repo", "view", repository];

/**
 * The arguments of `gh repo clone <remote> <path>`, run as the person's own login when a profile's checkout is missing. The list names no program: the caller runs it through its own `gh` seam.
 * @param remote the address the repository is cloned from
 * @param path the directory the checkout is cloned into
 */
export const repositoryCloneArguments = (remote: string, path: string): string[] => ["repo", "clone", remote, path];
