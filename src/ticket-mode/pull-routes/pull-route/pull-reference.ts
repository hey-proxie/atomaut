// @ts-check
/** The pull request a request names, by its address, `owner/repo#n` or `repo#n`, against the board's repositories. */

import type { PullRef, PullResolution,PullRouteDependencies } from "../index.types.ts";

const ADDRESS = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)\/?$/;

const OWNER_REPO = /^([\w.-]+)\/([\w.-]+)#(\d+)$/;

const REPO_ONLY = /^([\w.-]+)#(\d+)$/;

const FORMS = "a pull request's address (https://github.com/owner/repo/pull/5740), owner/repo#5740, or repo#5740";

/**
 * The pull request `owner/repository#number`. PURE.
 * @param repository the repository, as `owner/name`
 * @param number the pull request's number, as the reference wrote it
 */
const refOf = (repository: string, number: string): PullRef =>
  ({ url: `https://github.com/${repository}/pull/${Number(number)}`, repository, number: Number(number), short: `${repository}#${Number(number)}` });

/**
 * The pull request `ref` names, against the board's repositories, read only when the reference is a bare `repo#n`.
 * @param dependencies what the routes read and write through
 * @param ref the pull request reference the request sent
 */
export async function resolved(dependencies: PullRouteDependencies, ref: unknown): Promise<PullResolution> {
  const isBare = typeof ref === "string" && REPO_ONLY.test(ref.trim());
  return pullRefOf(ref, isBare ? await dependencies.repositories() : []);
}

/**
 * The pull request `ref` names, given `repositories` to resolve a bare `repo#n` against by the name after the slash (in any case), or why it names none: a form that is none of the three, or a bare name that matches no repository or more
 * than one, which lists the candidates rather than guess. PURE.
 */
export function pullRefOf(ref: unknown, repositories: readonly string[]): PullResolution {
  const text = typeof ref === "string" ? ref.trim() : "";
  const address = ADDRESS.exec(text) ?? OWNER_REPO.exec(text);
  if (address !== null) return { pull: refOf(`${address[1]}/${address[2]}`, address[3]) };
  const bare = REPO_ONLY.exec(text);
  if (bare === null) return { error: `pull must be ${FORMS}, not ${JSON.stringify(text.slice(0, 80))}` };
  const matches = repositories.filter((repository) => repository.slice(repository.indexOf("/") + 1).toLowerCase() === bare[1].toLowerCase());
  if (matches.length === 1) return { pull: refOf(matches[0], bare[2]) };
  const known = repositories.length === 0 ? "the board names no repositories" : `the board's repositories are ${repositories.join(", ")}`;
  return { error: matches.length === 0 ? `no repository of the board is named ${bare[1]} (${known}): name it as owner/repo#${bare[2]}`
    : `${bare[1]} names ${matches.length} of the board's repositories (${matches.join(", ")}): name it as owner/repo#${bare[2]}` };
}
