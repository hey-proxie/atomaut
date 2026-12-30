import type { Repository } from "../../dora/index.types.ts";

/**
 * The one npm package this repository's releases are read from, `null` for a tag repository. A release of another package in the same repository is not a deployment here, and several packages can publish together in one version pull request, so the declaration names the one read.
 * @param repository the declared repository, whose release kind says whether it has a package
 * @returns the npm package's name, or `null`
 */
export const npmPackageOf = (repository: Repository): string | null => (repository.release.kind === "npm" ? repository.release.package : null);
