/**
 * Which of the project's repositories this pull request and this checkout are, and what a wrong or missing `--repo` means for a `Closes` or a Region.
 */
import { homeProjectDeclaration } from "../../project/project-config.ts";
import type { CodeRepository } from "../../project/project-config.types.ts";
import { REPO } from "../../project/project-identity.ts";
import type { CommandRead } from "../index.types.ts";
import { flagAfter } from "../invocation-arguments.ts";
import type { BareClosesDependencies, BareClosesRefusal, FlagHintReads } from "./checkout-repository.types.ts";

/**
 * #2995: a bare `Closes #N` in another repository's PR names THAT repository's issue, and is refused. #4469: which
 * repository that is falls back to the checkout's `origin` when `--repo` is absent, FOR THIS TEST ONLY -- `checkRegion`'s
 * `prRepo` still picks the tree, as it did (#3149 keeps it a thing the caller says). Null when the rows name no bare
 * reference, or name one of this repository's.
 * @param dependencies the caller's arguments, the rows the body closes, and the readers the repository's name asks
 */
export function bareClosesRefusal(dependencies: BareClosesDependencies): BareClosesRefusal | null {
  const bareRepository = flagAfter(dependencies.rest, "--repo") ?? originRepositoryOf(dependencies.git, dependencies.code ?? homeProjectDeclaration().code) ?? REPO;
  const bare = bareRepository === REPO ? undefined : dependencies.references.find((reference) => reference.repo === null);
  if (bare) return { refusal: `pr-open: REFUSED -- \`Closes #${bare.number}\` names an issue of ${bareRepository}, not a row of ${REPO}. Write \`Closes ${REPO}#${bare.number}\`. Nothing was sent (#2995).`, note: null };
  return null;
}

/**
 * #2617: WHICH DECLARED REPOSITORY THIS TREE IS, by `--repo` (the flag `gh pr` takes to name one), as its key -- the first repository's,
 * the empty key, when the flag is absent or names none the declaration lists. It is what makes a Region entry's prefix mean a tree.
 * @param rest the args handed to `gh pr <mode>`
 * @param [code] the project's code repositories; absent, the declaration's
 */
export function treeKeyOf(rest: string[], code: readonly CodeRepository[] = homeProjectDeclaration().code): string {
  const repository = flagAfter(rest, "--repo");
  return code.find((entry) => entry.repo === repository)?.key ?? "";
}

/**
 * #3149/#4469: THE DECLARED REPOSITORY THIS CHECKOUT'S `origin` IS, or undefined when `origin` cannot be read or is no repository the project
 * declares. Shared by the `--repo` hint and by the bare `Closes #N` test, which must not fall back to the tracker for a PR opened from
 * another repository's checkout (lab#39: `Closes: #4305, #4372` accepted, #4372 shelved by B4 for 71 ticks).
 * An origin that cannot be read is no repository, and callers lose only a hint or a refusal they could not have made.
 * @param git runs one git command
 * @param code the project's code repositories
 */
export function originRepositoryOf(git: CommandRead, code: readonly CodeRepository[]): string | undefined {
  const remote = remoteSlugOf(git);
  return code.some((entry) => entry.repo === remote) ? remote : undefined;
}

export function remoteSlugOf(git: CommandRead): string | undefined {
  try {
    return /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\s*$/.exec(git(["remote", "get-url", "origin"]))?.[1];
  } catch (error) {
    void error;
    return undefined;
  }
}

/**
 * #3149: WHICH DECLARED REPOSITORY THIS CHECKOUT IS, said when `--repo` was not passed -- or "" when nothing needs saying. `treeKeyOf` reads
 * the flag only, so a session in another repository's worktree who left it off had that tree read as the first repository's and was refused
 * its own paths, in words that never named the flag; and followed the refusal's remedy (`Outside-Region:`) into false statements. The hint
 * is a line on the refusal, not an inference: `gh pr` picks its repository from the same remote, but WHICH TREE the Region is read against
 * stays a thing the caller says.
 * @param rest the args handed to `gh pr <mode>`
 * @param prRepository the repository the PR is read as opened in
 * @param dependencies the checkout's git reader and the project's code repositories
 * @param dependencies.git runs one git command
 * @param dependencies.code the project's code repositories
 */
export function repositoryFlagHint(rest: string[], prRepository: string, { git, code = homeProjectDeclaration().code }: FlagHintReads): string {
  if (flagAfter(rest, "--repo") !== null) return "";
  const remote = originRepositoryOf(git, code);
  if (remote === undefined || remote === prRepository) return "";
  return `\nThis checkout's origin is ${remote}, a repository of the project, and \`--repo\` was not passed, so these paths were read as ${prRepository}'s tree. `
    + `If the PR is for ${remote}, pass \`--repo ${remote}\` BEFORE writing any Outside-Region line (#3149).`;
}
