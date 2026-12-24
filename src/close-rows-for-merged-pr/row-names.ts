import { REPO } from "../project/project-identity.ts";

/**
 * A pull request of another repository arrives named `owner/repo#N`, and so does the row it closes, since a bare `#N` reads as this repository's.
 * @param prNumber the pull request's number, as given
 */
export const prName = (prNumber: string) => (prNumber.includes("#") ? prNumber : `#${prNumber}`);
/**
 * The row's name, in the full form when its pull request is of another repository.
 * @param n the row's number
 * @param prNumber the pull request's number, as given
 */
export const rowName = (n: number, prNumber: string) => (prNumber.includes("#") ? `${REPO}#${n}` : `#${n}`);
