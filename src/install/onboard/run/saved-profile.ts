/** The profile onboard sets up from: read when its file is there, else asked for and written. */

import type { SavedProfileInput } from "../../onboard.types.ts";
import { inHome } from "../home-paths.ts";
import { askProfile, parseProfile, profilePathOf, ProfileRefusalError, profileText } from "../onboard-profile.ts";
import type { Profile, ProfileRepository } from "../onboard-profile.types.ts";
import { askRepositories, parseRepository, pickedRepositories } from "../repository-clones.ts";
import { OnboardRefusalError } from "../run-inputs.ts";
import type { OnboardOptions, Session } from "../run-inputs.types.ts";

/**
 * The profile to set up from: read when its file is there, else asked for at a terminal and written there (mode 600), else refused by name. The questions
 * are asked of the repositories `--repo` names, or asked for when none was given.
 * A profile holds no secret, so a copy of it sets up another machine; a complete profile is asked only for the tracker's key and the reviewer App's private key, when its file is not there yet.
 * @param options the command's options
 * @param held the host file's clones, kept as they are
 * @param dependencies the session's dependencies
 */
export async function profileFor(options: OnboardOptions, held: Readonly<Record<string, string>>, dependencies: Session): Promise<Profile> {
  const path = profilePathOf(options.profile ?? "", dependencies.env, dependencies.home);
  if (dependencies.exists(path)) return readSavedProfile({ path, deps: dependencies });
  if (!dependencies.interactive) {
    throw new OnboardRefusalError(`there is no profile at ${path}. A profile is the answers onboard asks, saved as JSON with no secret in it; run \`atomaut onboard --profile ${options.profile}\` at a terminal to answer them and write it there, or copy one from another machine to ${path}.`);
  }
  const profile = await askProfile({ ask: dependencies.ask }, await profileRepos(options, held, dependencies), dependencies.catalog());
  dependencies.writeFile(path, profileText(profile));
  dependencies.say.done(`Answers saved to ${inHome(path, dependencies.home)}: copy it to set up another machine; it holds no secret`);
  return profile;
}

function readSavedProfile({ path, deps: dependencies }: SavedProfileInput): Profile {
  try {
    return parseProfile(dependencies.readFile(path), dependencies.catalog());
  } catch (error) {
    if (error instanceof ProfileRefusalError) throw new OnboardRefusalError(`${path}: ${error.message}`);
    throw error;
  }
}

/**
 * What the profile records of the repositories: `--repo`'s, else those picked from the folder and the code host (each with its repository, so a copy of the profile clones them), else those named by path.
 * @param options the command's options
 * @param held the host file's clones, kept as they are
 * @param dependencies the session's dependencies
 */
async function profileRepos(options: OnboardOptions, held: Readonly<Record<string, string>>, dependencies: Session): Promise<ProfileRepository[]> {
  const byPath = (repos: readonly string[]): ProfileRepository[] => repos.map((text) => parseRepository(text, dependencies)).map(([name, path]) => ({ name, path }));
  if (options.repos.length > 0) return byPath(options.repos);
  const picked = await pickedRepositories(held, dependencies);
  if (picked !== null) return picked.map(({ name, path, fullName }) => ({ name, remote: fullName, path: inHome(path, dependencies.home) }));
  return byPath(await askRepositories(dependencies));
}
