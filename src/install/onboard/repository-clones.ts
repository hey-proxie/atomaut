/**
 * The clone map onboard writes: the profile's repositories, the `--repo` flags, and the picks and the names a person gives at a terminal.
 */
import { basename, isAbsolute, resolve } from "node:path";
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { Profile, ProfileRepo } from "./onboard-profile.ts";
import { offerOrganisation, pickRepositories, type PickedRepository, type PickerDeps } from "./onboard-repos.ts";
import { PromptCancelled } from "../prompts.ts";
import { repositoryCloneArguments } from "../../ticket-port/repository-arguments.ts";
import { expandHome, inHome } from "./home-paths.ts";
import { isObject, ticketsOf } from "./host-file.ts";
import { firstLine } from "./program-lines.ts";
import { type OnboardOptions, OnboardRefusal, type Session } from "./run-inputs.ts";

/**
 * The clone map: the profile's repositories, then the `--repo` flags, which override them by name. A checkout a profile names that is missing is cloned.
 * A name the host file holds is kept as it is: the picker shows it as kept, at the path the file has.
 * @param input what the clone map is read from
 * @param input.options the command's options
 * @param input.profile the profile being set up, or null without one
 * @param input.host the host file as an object
 * @param input.deps the session's dependencies
 */
export async function clonesOf({ options, profile, host, deps }: Readonly<{ options: OnboardOptions; profile: Profile | null; host: Record<string, unknown>; deps: Session }>): Promise<Record<string, string>> {
  let clones: Record<string, string> = isObject(host.clones) ? { ...(host.clones as Record<string, string>) } : {};
  clones = addProfileClones(clones, profile, deps);
  const asking = profile === null && options.repos.length === 0 && deps.interactive;
  const picked = asking ? await pickedRepositories(clones, deps) : null;
  for (const { name, path } of picked ?? []) clones[name] ??= path;
  const typed = picked === null && asking ? await askRepositories(deps) : options.repos;
  clones = addRepoClones(clones, typed, deps);
  if (Object.keys(clones).length === 0) throw new OnboardRefusal("no repository to offer: give at least one --repo <name>=<path>, or a profile that names one");
  return clones;
}

/**
 * The clone map with the profile's repositories added, each cloned first when its checkout is missing.
 * @param clones the clone map, which is not changed
 * @param profile the profile being set up, or null without one
 * @param deps the session's dependencies
 * @returns a new clone map
 */
function addProfileClones(clones: Readonly<Record<string, string>>, profile: Profile | null, deps: Session): Record<string, string> {
  const added: Record<string, string> = { ...clones };
  for (const repo of profile?.repos ?? []) {
    const [name, path] = repoOfProfile(repo, deps);
    added[name] = path;
  }
  return added;
}

/**
 * The clone map with each `name=path` or path of `repos` added, in the order given.
 * @param clones the clone map, which is not changed
 * @param repos the repositories as the person typed them
 * @param deps the session's dependencies
 * @returns a new clone map
 */
function addRepoClones(clones: Readonly<Record<string, string>>, repos: readonly string[], deps: Session): Record<string, string> {
  const added: Record<string, string> = { ...clones };
  for (const repo of repos) {
    const [name, path] = parseRepo(repo, deps);
    added[name] = path;
  }
  return added;
}

/**
 * A profile's repository, as `[name, path]`. A checkout that is not there is cloned as the person's own GitHub login, when the profile names its repository;
 * one that is not there and has no repository to clone is refused by name.
 * @param repo the profile's repository
 * @param deps the session's dependencies
 */
function repoOfProfile(repo: ProfileRepo, deps: Session): [string, string] {
  const path = resolve(expandHome(repo.path, deps.home));
  if (!isAbsolute(path)) throw new OnboardRefusal(`repos ${repo.name}: the checkout must be an absolute path, or start with ~/`);
  if (!deps.isDirectory(path)) cloneMissing(repo, path, deps);
  return [repo.name, path];
}

function cloneMissing({ name, remote }: ProfileRepo, path: string, deps: Session): void {
  if (remote === undefined) throw new OnboardRefusal(`repos ${name}: ${path} is not a directory, and the profile names no repository to clone it from`);
  const cloned = deps.ghAs({})(repositoryCloneArguments(remote, path));
  if (cloned.status !== 0) throw new OnboardRefusal(`could not clone ${remote} to ${path}: ${firstLine(cloned)}. Run \`gh auth login\`, then onboard again.`);
  deps.say.done(`${remote}  ${inHome(path, deps.home)}`);
}

/**
 * `name=/path`, or a bare path named after its last directory. REFUSES a relative path and one that is not a directory.
 * @param text the `--repo` value, as the person typed it
 * @param deps the session's dependencies
 */
export function parseRepo(text: string, deps: Session): [string, string] {
  const at = text.indexOf("=");
  const [name, raw] = at > 0 ? [text.slice(0, at), text.slice(at + 1)] : [basename(text.replace(/\/+$/, "")), text];
  const path = expandHome(raw.trim(), deps.home);
  if (!isAbsolute(path)) throw new OnboardRefusal(`--repo ${text}: the checkout must be an absolute path`);
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new OnboardRefusal(`--repo ${text}: a repository name is letters, digits, \`.\`, \`_\` and \`-\``);
  if (!deps.isDirectory(path)) throw new OnboardRefusal(`--repo ${text}: ${path} is not a directory`);
  return [name, resolve(path)];
}

/**
 * The repositories a person picks at a terminal: the checkouts in the folder onboard runs in, and more from the code host's organisations. `held` is the host file's clones, kept as they are.
 * @param held the host file's clones, kept as they are
 * @param deps the session's dependencies
 * @returns null when the code host lists no repositories or nothing was found to pick from: the caller asks for paths, as it always did
 * @throws OnboardRefusal when the person stops a prompt
 */
export async function pickedRepositories(held: Readonly<Record<string, string>>, deps: Session): Promise<PickedRepository[] | null> {
  const repositories = deps.codeHost().repositories;
  if (repositories === undefined) return null;
  return pickOrRefuse(held, repositories, deps);
}

async function pickOrRefuse(held: Readonly<Record<string, string>>, repositories: NonNullable<CodeHost["repositories"]>, deps: Session): Promise<PickedRepository[] | null> {
  return refusingCancel(() => pickRepositories(held, pickerDepsOf(repositories, deps)));
}

function pickerDepsOf(repositories: NonNullable<CodeHost["repositories"]>, deps: Session): PickerDeps {
  return { cwd: deps.cwd, home: deps.home, repositories, prompts: deps.prompts, out: deps.say, isDirectory: deps.isDirectory, exists: deps.exists, readFile: deps.readFile, listDir: deps.listDir };
}

/** What `ask` answers; a prompt the person stopped is onboard's refusal. */
async function refusingCancel<T>(ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    if (error instanceof PromptCancelled) throw new OnboardRefusal("onboard was stopped at the repositories, and its other steps did not run");
    throw error;
  }
}

/**
 * What onboard writes as `tickets.cloneOrganisation`: true when the profile says so, or when a person at a terminal says yes to the one question; else undefined, and nothing is written. A host file or a profile that already answers is not asked about.
 * @param input what the answer is read from
 * @param input.clones the clone map onboard writes
 * @param input.profile the profile being set up, or null without one
 * @param input.host the host file as an object
 * @param deps the session's dependencies
 */
export async function cloneOrganisationAnswer({ clones, profile, host }: Readonly<{ clones: Record<string, string>; profile: Profile | null; host: Record<string, unknown> }>, deps: Session): Promise<true | undefined> {
  if (profile?.cloneOrganisation !== undefined) return profile.cloneOrganisation || undefined;
  if (!deps.interactive || ticketsOf(host).cloneOrganisation !== undefined) return undefined;
  const repositories = deps.codeHost().repositories;
  if (repositories === undefined) return undefined;
  return (await refusingCancel(() => offerOrganisation(clones, pickerDepsOf(repositories, deps)))) || undefined;
}

/**
 * The repositories a person names at a terminal, one per line, until an empty line.
 * @param deps the session's dependencies
 */
export async function askRepositories(deps: Session): Promise<string[]> {
  deps.say.note("Name the repositories a worker can choose from: one checkout path per line, or name=path. An empty line finishes.");
  const repos: string[] = [];
  for (let line = (await deps.ask("Repository: ")).trim(); line !== ""; line = (await deps.ask("Repository: ")).trim()) repos.push(line);
  return repos;
}
