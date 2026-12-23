/**
 * Imports only the code host slot, on purpose: importing the rows plugin would load row mode on a host that has none.
 */
import { loadedCodeHost } from "../plugins/code-host-slot.ts";

/**
 * The code host's arguments that view a repository, not row mode's: onboard runs on a host with no `rows`.
 * @param repo the repository to view
 */
export const repoViewArgs = (repo: string): string[] => loadedCodeHost().repoViewArgs(repo);

/**
 * The code host's arguments that clone a repository, not row mode's: the conventions install runs on a host with no `rows`.
 * @param remote the repository's remote address to clone from
 * @param path the directory the clone is written to
 */
export const repoCloneArgs = (remote: string, path: string): string[] => loadedCodeHost().repoCloneArgs(remote, path);
