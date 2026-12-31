import type { Held, HostStep, PickedRepository, PickerDependencies, Row } from "./onboard-repos.types.ts";
import { onePerRepository, pickFromFolder } from "./onboard-repos/folder-step.ts";
import { heldOf, keptRows } from "./onboard-repos/held-repositories.ts";
import { rowsOfListed } from "./onboard-repos/listed-rows.ts";
import { pickListed } from "./onboard-repos/pick-listed.ts";
import { summaryOf } from "./onboard-repos/summary.ts";
import { surroundingsOf } from "./onboard-surroundings.ts";

/** What is said when step 2 cannot list: what to run. With nothing found to go on with, it ends with {@link NAME_THEM_BY_PATH}. */
const UNREADABLE = "could not list your GitHub repositories (run `gh auth login` if you are not signed in)";
const NAME_THEM_BY_PATH = ", so name them by path";

/**
 * Picks the repositories a worker can choose from: the checkouts in the folder onboard runs in, then, if asked, more from the code host. `clones` is the host file's own, kept as it is.
 * Prints the summary before it returns, with a blank line either side to set it apart from the prompts above and the steps that follow. @returns the repositories picked, or null when none were found and the code host could not list any: the caller asks for paths instead
 * @param clones the host file's own clones, kept as they are
 * @param dependencies the picker's dependencies
 * @throws PromptCancelledError when the person stops a prompt
 */
export async function pickRepositories(clones: Held, dependencies: PickerDependencies): Promise<PickedRepository[] | null> {
  const surroundings = surroundingsOf(dependencies);
  const held = heldOf(clones, surroundings);
  const scanned = surroundings.checkouts();
  const found = onePerRepository(scanned.found, held);
  const fromFolder = await pickFromFolder({ found, folderRead: scanned.folderRead, held, dependencies, surroundings });
  const rows = await withHostRows({ shown: found, picked: fromFolder, held, dependencies, surroundings });
  if (rows === null) return null;
  dependencies.out.note(`\n${summaryOf([...rows, ...keptRows(rows, held, surroundings)], surroundings)}\n`);
  return rows.flatMap(({ name, path, fullName, ok, picked }) => (ok && picked && fullName !== null ? { name, path, fullName } : [])).toSorted((a, b) => a.name.localeCompare(b.name));
}

/** Step 1's rows in `context`, with step 2's after them when nothing was found or the person asks for more; null when step 2 gives null. */
async function withHostRows(context: HostStep): Promise<readonly Row[] | null> {
  const { shown, picked, dependencies } = context;
  if (shown.length > 0 && !await dependencies.prompts.confirm({ message: "Add repositories not cloned here?", initial: false })) return picked;
  const added = await addFromHost(context);
  return added === null ? null : [...picked, ...added];
}

/**
 * Step 2 as a whole: the rows it adds (none when the code host cannot list and step 1 found something to go on with), or null when it cannot list and nothing was found, so the caller asks for paths.
 * @param context step 2's start: the checkouts step 1 showed, the rows it picked, the held clones, and the dependencies and surroundings
 */
async function addFromHost(context: HostStep): Promise<Row[] | null> {
  const { shown, held, dependencies, surroundings } = context;
  const listed = await pickListed(context);
  if (listed !== null) return rowsOfListed(listed, { held, dependencies, surroundings });
  if (shown.length > 0) {
    dependencies.out.note(UNREADABLE);
    return [];
  }
  dependencies.out.note(`${UNREADABLE}${NAME_THEM_BY_PATH}`);
  return null;
}
