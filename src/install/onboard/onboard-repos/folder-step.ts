/** Step 1 of the picker: the repositories checked out in the folder onboard runs in. */
import { basename } from "node:path";

import type { Choice } from "../../prompts/prompts.types.ts";
import type { Held, PickerContext, Row } from "../onboard-repos.types.ts";
import type { Checkout } from "../onboard-surroundings.types.ts";
import type { FolderPickContext } from "./folder-step.types.ts";
import { heldElsewhere, KEPT,keyAt } from "./held-repositories.ts";
import { pickWithoutClash, sharedName } from "./name-clash.ts";
import { repositoryCount } from "./repository-words.ts";

export async function pickFromFolder({ found, folderRead, held, dependencies, surroundings }: FolderPickContext): Promise<Row[]> {
  if (found.length > 0) return foundRows(await pickFound(found, held, { dependencies, surroundings }), held);
  if (folderRead) dependencies.out.note(`No repositories from GitHub in ${surroundings.shown(dependencies.cwd)}`);
  return [];
}

/**
 * Step 1: what is checked out in the folder, pre-ticked.
 * @param found the main checkouts step 1 offers
 * @param held the host file's clones, by name
 * @param context the picker's dependencies and surroundings
 */
async function pickFound(found: readonly Checkout[], held: Held, context: PickerContext): Promise<Checkout[]> {
  const { dependencies, surroundings } = context;
  const hintOf = (checkout: Checkout): string => {
    const elsewhere = heldElsewhere(checkout, held);
    const where = elsewhere === undefined ? surroundings.shown(checkout.path) : `in the host file at ${surroundings.shown(elsewhere)}: kept there`;
    return `${checkout.repository.fullName}  ${where}`;
  };
  const choices: Choice<string>[] = found.map((checkout) => ({ value: checkout.repository.fullName, label: checkout.repository.name, hint: hintOf(checkout) }));
  const clashOf = (picked: readonly string[]) => sharedName(found.filter(({ repository }) => picked.includes(repository.fullName)).map(({ repository }) => repository));
  const picked = await pickWithoutClash({ message: `Found ${repositoryCount(found.length)} in ${surroundings.shown(dependencies.cwd)}`, choices, ticked: choices.map(({ value }) => value), filter: false, required: false }, clashOf, dependencies);
  return found.filter(({ repository }) => picked.includes(repository.fullName));
}

/**
 * The checkout rows of step 1: each ticked checkout, under the name the host file holds it by (its path's key, else the code host's name), at the path the host file holds it at.
 * @param ticked the checkouts the person ticked
 * @param held the host file's clones, by name
 */
function foundRows(ticked: readonly Checkout[], held: Held): Row[] {
  return ticked.map((checkout): Row => {
    const { repository, path } = checkout;
    const elsewhere = heldElsewhere(checkout, held);
    if (elsewhere !== undefined) return { name: repository.name, path: elsewhere, fullName: repository.fullName, ok: true, how: KEPT, picked: true };
    return { name: keyAt(held, path) ?? repository.name, path, fullName: repository.fullName, ok: true, how: "found", picked: true };
  });
}

/**
 * One checkout for each repository found: when several are of one repository, the host file's path wins (onboard's keep rule), then the folder that has the repository's name, then the first in path order.
 * @param found the main checkouts the scan found
 * @param held the host file's clones, by name
 * @returns the checkouts by name, case-insensitively
 */
export function onePerRepository(found: readonly Checkout[], held: Held): Checkout[] {
  const byRepository = new Map<string, Checkout[]>();
  for (const checkout of found) byRepository.set(checkout.repository.fullName.toLowerCase(), [...(byRepository.get(checkout.repository.fullName.toLowerCase()) ?? []), checkout]);
  const chosen = byRepository.values().map((checkouts) => {
    const sorted = checkouts.toSorted((a, b) => a.path.localeCompare(b.path));
    return sorted.find(({ path }) => keyAt(held, path) !== undefined) ?? sorted.find(({ path, repository }) => basename(path) === repository.name) ?? sorted[0];
  }).toArray();
  return chosen.toSorted((a, b) => a.repository.name.localeCompare(b.repository.name) || a.repository.fullName.localeCompare(b.repository.fullName));
}
