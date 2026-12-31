/** The question after the pick: may the board clone the rest of the chosen repositories' organisations by itself. */
import { organisationsAmong } from "../../../ticket-mode/worktree-ready/org-repos/organisation-answers.ts";
import type { Held, PickerDependencies } from "../onboard-repos.types.ts";
import { surroundingsOf } from "../onboard-surroundings.ts";
import { heldOf } from "./held-repositories.ts";
import type { Others } from "./organisation-offer.types.ts";
import { isSame } from "./repository-words.ts";

/**
 * Asks whether the board may clone every other repository of the chosen ones' organisations by itself, default no. Nothing is asked, and the answer is no, when they have no other live repository or a list cannot be read.
 * @param clones the chosen repositories, each name with its path
 * @param dependencies the picker's dependencies
 * @throws PromptCancelledError when the person stops the prompt
 */
export async function isOrganisationCloneWanted(clones: Held, dependencies: PickerDependencies): Promise<boolean> {
  const others = othersOf(clones, dependencies);
  if (others === null || others.count === 0) return false;
  const message = `Let the board clone every other repository of ${others.organisations.join(", ")} by itself? ${others.count} now, and new ones as they are made`;
  return dependencies.prompts.confirm({ message, initial: false });
}

/**
 * What {@link isOrganisationCloneWanted} asks about, for the repositories of `clones`, or null when a list cannot be read. A clone of no repository of the code host's counts for nothing.
 * @param clones the chosen repositories, each name with its path
 * @param dependencies the picker's dependencies, read through the surroundings
 */
function othersOf(clones: Held, dependencies: PickerDependencies): Others | null {
  const surroundings = surroundingsOf(dependencies);
  const chosen = Object.values(heldOf(clones, surroundings)).flatMap((path) => surroundings.repositoryOf(path)?.fullName ?? []);
  const organisations = organisationsAmong(chosen);
  const lists = organisations.map((login) => dependencies.repositories.readRepositories({ login, kind: "organisation" }));
  if (lists.includes(null)) return null;
  return { organisations, count: lists.flatMap((list) => (list === null ? [] : list)).filter(({ fullName }) => chosen.every((name) => !isSame(name, fullName))).length };
}
