/** Step 2's questions: whose repositories to list on the code host, and which of them to add. */
import type { HostRepository, RepositoryOwner } from "../../../plugins/contracts/code-host/repository-picking.types.ts";
import type { Choice } from "../../prompts/prompts.types.ts";
import type { HostStep, PickerDependencies } from "../onboard-repos.types.ts";
import { heldKeyOf, heldRepositories } from "./held-repositories.ts";
import type { AddableHintContext, ChooseAddableContext } from "./host-choices.types.ts";
import { addableClashOf, pickWithoutClash } from "./name-clash.ts";
import { isSame, ownerOf } from "./repository-words.ts";

/**
 * Step 2: the listed repositories the person ticks, other than those step 1 showed.
 * @param context step 2's start: the checkouts step 1 showed, the rows it picked, the held clones, and the dependencies and surroundings
 * @returns the repositories ticked, or null when the code host could not list them
 */
export async function pickListed(context: HostStep): Promise<HostRepository[] | null> {
  const { picked, held, dependencies, surroundings } = context;
  const heldRepos = heldRepositories(held, surroundings);
  const interesting = [...picked.flatMap(({ fullName }) => (fullName === null ? [] : ownerOf(fullName))), ...heldRepos.flatMap(({ repository }) => (repository === null ? [] : ownerOf(repository.fullName)))];
  const options = await optionsToAdd(interesting, context);
  if (options === null) return null;
  if (options.length === 0) {
    dependencies.out.note("There are no other repositories to add.");
    return [];
  }
  return chooseAddable(options, { picked, held, heldRepos, dependencies, surroundings });
}

async function optionsToAdd(interesting: readonly string[], { shown, dependencies }: HostStep): Promise<HostRepository[] | null> {
  const listed = await listedRepositories(interesting, dependencies);
  if (listed === null) return null;
  return listed.filter((repository) => shown.every((checkout) => !isSame(checkout.repository.fullName, repository.fullName)));
}

async function listedRepositories(interesting: readonly string[], dependencies: PickerDependencies): Promise<HostRepository[] | null> {
  const owners = await pickOwners(interesting, dependencies);
  return owners === null ? null : repositoriesOf(owners, dependencies);
}

async function chooseAddable(options: readonly HostRepository[], context: ChooseAddableContext): Promise<HostRepository[]> {
  const { picked, held, heldRepos, dependencies, surroundings } = context;
  const choices: Choice<string>[] = options.map((repository) => ({ value: repository.fullName, label: repository.fullName, hint: addableHint({ repository, held, heldRepos, surroundings }) }));
  const ticked = options.filter((repository) => heldKeyOf(repository, heldRepos) !== undefined).map(({ fullName }) => fullName);
  const chosen = await pickWithoutClash({ message: "Repositories to add (type to filter)", choices, ticked, filter: true, required: false }, addableClashOf(options, picked, heldRepos), dependencies);
  return options.filter(({ fullName }) => chosen.includes(fullName));
}

function addableHint({ repository, held, heldRepos, surroundings }: AddableHintContext): string {
  const key = heldKeyOf(repository, heldRepos);
  return key === undefined ? "not cloned" : `in the host file ${surroundings.shown(held[key])}`;
}

/**
 * Step 2, the owners: the account and its organisations, with the owners of what is already picked or held ticked.
 * @param interesting the owners of what is already picked or held
 * @param dependencies the picker's dependencies
 * @returns the owners ticked, or null when the code host cannot list them
 */
async function pickOwners(interesting: readonly string[], dependencies: PickerDependencies): Promise<RepositoryOwner[] | null> {
  const owners = dependencies.repositories.readOwners();
  if (owners === null) return null;
  const choices: Choice<string>[] = owners.map(({ login, kind }) => ({ value: login, label: kind === "account" ? `${login} (your account)` : login }));
  const ticked = owners.filter(({ login }) => interesting.some((owner) => isSame(owner, login))).map(({ login }) => login);
  const picked = await dependencies.prompts.pickMany({ message: "Organisations to add repositories from", choices, ticked, filter: false, required: true });
  return owners.filter(({ login }) => picked.includes(login));
}

/**
 * The repositories of `owners`, each once, by `owner/name`. A list the code host cannot give is said and left out.
 * @param owners the owners whose repositories to list
 * @param dependencies the picker's dependencies
 * @returns null when none could be given
 */
function repositoriesOf(owners: readonly RepositoryOwner[], dependencies: PickerDependencies): HostRepository[] | null {
  const lists = owners.map((owner) => ({ owner, repositories: dependencies.repositories.readRepositories(owner) }));
  for (const { owner, repositories } of lists) if (repositories === null) dependencies.out.note(`could not list ${owner.login}'s repositories`);
  if (lists.every(({ repositories }) => repositories === null)) return null;
  const byName = new Map<string, HostRepository>();
  const listed = lists.flatMap(({ repositories }) => (repositories === null ? [] : repositories));
  for (const repository of listed) byName.set(repository.fullName.toLowerCase(), repository);
  return byName.values().toArray().toSorted((a, b) => a.name.localeCompare(b.name) || a.fullName.localeCompare(b.fullName));
}
