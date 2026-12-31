/**
 * The clone map onboard writes: the profile's repositories, the `--repo` flags, and the picks and the names a person gives at a terminal.
 */
import { basename, isAbsolute, resolve } from "node:path";

import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { repositoryCloneArguments } from "../../ticket-port/repository-arguments.ts";
import { PromptCancelledError } from "../prompts/prompts.ts";
import { expandHome, inHome } from "./home-paths.ts";
import { isObject, ticketsOf } from "./host-file.ts";
import type { Profile, ProfileRepository } from "./onboard-profile.types.ts";
import { pickRepositories } from "./onboard-repos.ts";
import type { PickedRepository, PickerDependencies } from "./onboard-repos.types.ts";
import { isOrganisationCloneWanted } from "./onboard-repos/organisation-offer.ts";
import { firstLine } from "./program-lines.ts";
import type { CloneOrganisationInput, ClonesInput, PromptAction } from "./repository-clones.types.ts";
import { OnboardRefusalError } from "./run-inputs.ts";
import type { Session } from "./run-inputs.types.ts";

/**
 * The clone map: the profile's repositories, then the `--repo` flags, which override them by name. A checkout a profile names that is missing is cloned.
 * A name the host file holds is kept as it is: the picker shows it as kept, at the path the file has.
 * @param input what the clone map is read from
 * @param input.options the command's options
 * @param input.profile the profile being set up, or null without one
 * @param input.host the host file as an object
 * @param input.deps the session's dependencies
 */
export async function clonesOf({ options, profile, host, deps: dependencies }: ClonesInput): Promise<Record<string, string>> {
  let clones: Record<string, string> = isObject(host.clones) ? { ...(host.clones as Record<string, string>) } : {};
  clones = addProfileClones(clones, profile, dependencies);
  const asking = profile === null && options.repos.length === 0 && dependencies.interactive;
  const picked = asking ? await pickedRepositories(clones, dependencies) : null;
  const pickedInOrder = picked ?? [];
  for (const { name, path } of pickedInOrder) clones[name] ??= path;
  const typed = picked === null && asking ? await askRepositories(dependencies) : options.repos;
  clones = addRepositoryClones(clones, typed, dependencies);
  if (Object.keys(clones).length === 0) throw new OnboardRefusalError("no repository to offer: give at least one --repo <name>=<path>, or a profile that names one");
  return clones;
}

/**
 * The clone map with the profile's repositories added, each cloned first when its checkout is missing.
 * @param clones the clone map, which is not changed
 * @param profile the profile being set up, or null without one
 * @param dependencies the session's dependencies
 * @returns a new clone map
 */
function addProfileClones(clones: Readonly<Record<string, string>>, profile: Profile | null, dependencies: Session): Record<string, string> {
  const added: Record<string, string> = { ...clones };
  const repositories = profile?.repos ?? [];
  for (const repository of repositories) {
    const [name, path] = repositoryOfProfile(repository, dependencies);
    added[name] = path;
  }
  return added;
}

/**
 * The clone map with each `name=path` or path of `repos` added, in the order given.
 * @param clones the clone map, which is not changed
 * @param repos the repositories as the person typed them
 * @param dependencies the session's dependencies
 * @returns a new clone map
 */
function addRepositoryClones(clones: Readonly<Record<string, string>>, repos: readonly string[], dependencies: Session): Record<string, string> {
  const added: Record<string, string> = { ...clones };
  for (const repository of repos) {
    const [name, path] = parseRepository(repository, dependencies);
    added[name] = path;
  }
  return added;
}

/**
 * A profile's repository, as `[name, path]`. A checkout that is not there is cloned as the person's own GitHub login, when the profile names its repository;
 * one that is not there and has no repository to clone is refused by name.
 * @param repository the profile's repository
 * @param dependencies the session's dependencies
 */
function repositoryOfProfile(repository: ProfileRepository, dependencies: Session): [string, string] {
  const path = resolve(expandHome(repository.path, dependencies.home));
  if (!isAbsolute(path)) throw new OnboardRefusalError(`repos ${repository.name}: the checkout must be an absolute path, or start with ~/`);
  if (!dependencies.isDirectory(path)) cloneMissing(repository, path, dependencies);
  return [repository.name, path];
}

function cloneMissing({ name, remote }: ProfileRepository, path: string, dependencies: Session): void {
  if (remote === undefined) throw new OnboardRefusalError(`repos ${name}: ${path} is not a directory, and the profile names no repository to clone it from`);
  const cloned = dependencies.ghAs({})(repositoryCloneArguments(remote, path));
  if (cloned.status !== 0) throw new OnboardRefusalError(`could not clone ${remote} to ${path}: ${firstLine(cloned)}. Run \`gh auth login\`, then onboard again.`);
  dependencies.say.done(`${remote}  ${inHome(path, dependencies.home)}`);
}

/**
 * `name=/path`, or a bare path named after its last directory. REFUSES a relative path and one that is not a directory.
 * @param text the `--repo` value, as the person typed it
 * @param dependencies the session's dependencies
 */
export function parseRepository(text: string, dependencies: Session): [string, string] {
  const at = text.indexOf("=");
  const [name, raw] = at > 0 ? [text.slice(0, at), text.slice(at + 1)] : [basename(text.replace(/\/+$/, "")), text];
  const path = expandHome(raw.trim(), dependencies.home);
  if (!isAbsolute(path)) throw new OnboardRefusalError(`--repo ${text}: the checkout must be an absolute path`);
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new OnboardRefusalError(`--repo ${text}: a repository name is letters, digits, \`.\`, \`_\` and \`-\``);
  if (!dependencies.isDirectory(path)) throw new OnboardRefusalError(`--repo ${text}: ${path} is not a directory`);
  return [name, resolve(path)];
}

/**
 * The repositories a person picks at a terminal: the checkouts in the folder onboard runs in, and more from the code host's organisations. `held` is the host file's clones, kept as they are.
 * @param held the host file's clones, kept as they are
 * @param dependencies the session's dependencies
 * @returns null when the code host lists no repositories or nothing was found to pick from: the caller asks for paths, as it always did
 * @throws OnboardRefusalError when the person stops a prompt
 */
export async function pickedRepositories(held: Readonly<Record<string, string>>, dependencies: Session): Promise<PickedRepository[] | null> {
  const repositories = dependencies.codeHost().repositories;
  if (repositories === undefined) return null;
  return pickOrRefuse(held, repositories, dependencies);
}

async function pickOrRefuse(held: Readonly<Record<string, string>>, repositories: NonNullable<CodeHost["repositories"]>, dependencies: Session): Promise<PickedRepository[] | null> {
  return refusingCancel(() => pickRepositories(held, pickerDependenciesOf(repositories, dependencies)));
}

function pickerDependenciesOf(repositories: NonNullable<CodeHost["repositories"]>, dependencies: Session): PickerDependencies {
  return { cwd: dependencies.cwd, home: dependencies.home, repositories, prompts: dependencies.prompts, out: dependencies.say, isDirectory: dependencies.isDirectory, exists: dependencies.exists, readFile: dependencies.readFile, listDir: dependencies.listDir };
}

/** What `ask` answers; a prompt the person stopped is onboard's refusal. */
async function refusingCancel<T>(ask: PromptAction<T>): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    if (error instanceof PromptCancelledError) throw new OnboardRefusalError("onboard was stopped at the repositories, and its other steps did not run");
    throw error;
  }
}

/**
 * What onboard writes as `tickets.cloneOrganisation`: true when the profile says so, or when a person at a terminal says yes to the one question; else undefined, and nothing is written. A host file or a profile that already answers is not asked about.
 * @param input what the answer is read from
 * @param input.clones the clone map onboard writes
 * @param input.profile the profile being set up, or null without one
 * @param input.host the host file as an object
 * @param dependencies the session's dependencies
 */
export async function cloneOrganisationAnswer({ clones, profile, host }: CloneOrganisationInput, dependencies: Session): Promise<true | undefined> {
  if (profile?.cloneOrganisation !== undefined) return profile.cloneOrganisation || undefined;
  if (!dependencies.interactive || ticketsOf(host).cloneOrganisation !== undefined) return undefined;
  const repositories = dependencies.codeHost().repositories;
  if (repositories === undefined) return undefined;
  return (await refusingCancel(() => isOrganisationCloneWanted(clones, pickerDependenciesOf(repositories, dependencies)))) || undefined;
}

/**
 * The repositories a person names at a terminal, one per line, until an empty line.
 * @param dependencies the session's dependencies
 */
export async function askRepositories(dependencies: Session): Promise<string[]> {
  dependencies.say.note("Name the repositories a worker can choose from: one checkout path per line, or name=path. An empty line finishes.");
  const repos: string[] = [];
  let line = await askLine(dependencies);
  while (line !== "") {
    repos.push(line);
    line = await askLine(dependencies);
  }
  return repos;
}

async function askLine(dependencies: Session): Promise<string> {
  const reply = await dependencies.ask("Repository: ");
  return reply.trim();
}
