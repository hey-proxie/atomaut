/** The host file names a repository once: ticked repositories that share a name are asked again. */
import type { HostRepository } from "../../../plugins/contracts/code-host/repository-picking.types.ts";
import type { Prompts } from "../../prompts/prompts.types.ts";
import type { HeldRepository, HostStep, PickerDependencies } from "../onboard-repos.types.ts";
import type { AskedPicks, ClashCandidate, ClashOf } from "./name-clash.types.ts";
import { isSame } from "./repository-words.ts";

/**
 * Asks `question` again, with the person's ticks kept, until `clashOf` finds nothing wrong with the answer. The host file names a repository once, so two ticked repositories with one name are asked again.
 * @param question the prompt to ask, with its choices
 * @param clashOf finds what is wrong with the picks, as a sentence, or null when nothing is
 * @param dependencies the picker's dependencies
 */
export async function pickWithoutClash(question: Parameters<Prompts["pickMany"]>[0], clashOf: ClashOf, dependencies: PickerDependencies): Promise<string[]> {
  let answer = await askNotingClash(question, clashOf, dependencies);
  while (answer.clash !== null) answer = await askNotingClash({ ...question, ticked: answer.picked }, clashOf, dependencies);
  return answer.picked;
}

async function askNotingClash(question: Parameters<Prompts["pickMany"]>[0], clashOf: ClashOf, dependencies: PickerDependencies): Promise<AskedPicks> {
  const picked = await dependencies.prompts.pickMany(question);
  const clash = clashOf(picked);
  if (clash !== null) dependencies.out.note(clash);
  return { picked, clash };
}

export function addableClashOf(options: readonly HostRepository[], picked: HostStep["picked"], heldRepos: readonly HeldRepository[]): ClashOf {
  return (chosen) => {
    const repositories = options.filter(({ fullName }) => chosen.includes(fullName));
    return sharedName([...picked.flatMap(({ fullName, name }) => (fullName === null ? [] : { name, fullName })), ...repositories]) ?? heldClash(repositories, heldRepos);
  };
}

/** The first two repositories in `picked` that share a name, as a sentence, or null. */
export function sharedName(picked: readonly ClashCandidate[]): string | null {
  for (const [at, one] of picked.entries()) {
    const other = picked.slice(at + 1).find((candidate) => candidate.name === one.name && !isSame(candidate.fullName, one.fullName));
    if (other !== undefined) return `${one.fullName} and ${other.fullName} are both named ${one.name}, and the host file names a repository once: pick one`;
  }
  return null;
}

/**
 * A sentence when a repository's name is already held for another repository, or null.
 * @param repositories the repositories the person ticked
 * @param heldRepos the host file's clones as repositories
 */
function heldClash(repositories: readonly HostRepository[], heldRepos: readonly HeldRepository[]): string | null {
  const holders = heldRepos.flatMap(({ key, repository }) => (repository === null ? [] : { key, fullName: repository.fullName }));
  for (const repository of repositories) {
    const holder = holders.find(({ key, fullName }) => key === repository.name && !isSame(fullName, repository.fullName));
    if (holder !== undefined) return `${repository.fullName} and ${holder.fullName} (in the host file) are both named ${repository.name}, and the host file names a repository once: pick one`;
  }
  return null;
}
