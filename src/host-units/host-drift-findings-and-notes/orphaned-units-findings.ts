/**
 * The findings for installed units this repository no longer ships, each with the origin that says why it is an orphan.
 */
import { readdirSync } from "node:fs";
import { INSTALLED_DIR, SHIPPED_DIR, shippedUnitNames, unitPrefix } from "../shipped-unit-texts-and-declarations.ts";
import type { Finding, OrphanOrigin } from "./index.types.ts";
import type { OrphanedUnitsDependencies, UnknownOriginInput } from "./orphaned-units-findings.types.ts";
import { defaultGit, orphanOrigin } from "./orphan-origin-git.ts";

/**
 * UNITS THE HOST STILL RUNS THAT THIS REPOSITORY NO LONGER SHIPS -- the inverse of every other check
 * here, and the one that was missing on the day it mattered.
 *
 * MEASURED 2026-09-22. #1941 retired `a11ign-fleet-gated-nightly.{service,timer}`: the 01:00 batch
 * became `work-gate.ts`'s `fleet-batch-due` cause, and the unit files were DELETED from
 * `packages/agent-org/host/` precisely so `host:install` could not put the clock back beside the gate
 * cause. The PR merged. And the timer was still installed, still `enabled`, still `active`, and still
 * scheduled for 01:00 the next morning:
 *
 *     Wed 2026-09-23 01:00:00 UTC   a11ign-fleet-gated-nightly.timer
 *
 * **Deleting a unit from the repository does not remove it from the host.** So the org was one night
 * away from dispatching the same fleet batch twice, from two mechanisms at two cadences -- the exact
 * outcome the deletion was written to prevent.
 *
 * AND `host:check` SAID EVERYTHING WAS FINE, because every check it had asked "is what we ship
 * installed?" and none asked "is what is installed still ours?". It printed
 * "every shipped unit is installed, current and running" over a live orphan. It was caught by hand, by
 * going to look -- which is the one way of finding things this file exists to replace.
 *
 * SCOPED TO THIS ORG'S OWN PREFIX. The host runs units nobody here wrote (`launchpadlib-cache-clean`,
 * anything the distribution ships), and reporting those would be both wrong and the fastest possible
 * route to somebody ignoring this command. Only `a11ign-*` is ours to have an opinion about.
 *
 * `readDir` RATHER THAN `read`, and the name is load-bearing: `hostUnitDrift` hands ONE deps bag to
 * `unitState` (whose `read` is `readFileSync`) and to this (whose read is `readdirSync`). Sharing the
 * name makes the bag's type unsatisfiable -- tsc's own words, "Type 'utf8' has no properties in common".
 * NOT SHIPPED HAS TWO CAUSES AND ONLY ONE OF THEM IS RETIREMENT (#1993). Until this row the check had
 * ONE BIT -- "installed and not in the tree" -- and spelled it *NO LONGER SHIPPED*, which is an
 * inference about the past and not something the bit can carry. On 2026-09-22 it printed that over
 * `a11ign-board-report.{service,timer}`, hand-installed on 2026-09-18 and never committed: the LIVE
 * daily board dispatch, firing at 07:10 every morning. The remedy it named deletes them, and nothing
 * would have reported the loss except an edition that never arrived. `git log --diff-filter=D` is what
 * separates the two, so the report says which it found rather than assuming the safe-looking one.
 * @param dependencies the shipped units, and the folders and `git` the orphans are read from
 */
export function orphanedUnits(dependencies: OrphanedUnitsDependencies = {}): Finding[] {
  const { shippedDir: shippedDirectory = SHIPPED_DIR, installedDir: installedDirectory = INSTALLED_DIR, readDir: readDirectory = readdirSync, git = defaultGit } = dependencies;
  const shipped = new Set(shippedUnitNames(dependencies));
  return installedFileNames(installedDirectory, readDirectory)
    .filter((n) => isOwnUnitFile(n, unitPrefix(dependencies)) && !shipped.has(n))
    .toSorted((a, b) => (a < b ? -1 : Number(a > b)))
    .map((unit) => orphanFinding(unit, orphanOrigin(unit, { shippedDir: shippedDirectory, git })));
}

function isOwnUnitFile(name: string, prefix: string): boolean {
  return name.startsWith(prefix) && (name.endsWith(".service") || name.endsWith(".timer"));
}

/**
 * A missing directory counts as an empty one here: nothing is installed, so nothing is orphaned. The missing-unit half of the check already reports the absence.
 * @param installedDirectory the folder the installed units sit in
 * @param readDirectory the function that lists a folder, `readdirSync` in production
 */
function installedFileNames(installedDirectory: string, readDirectory: typeof readdirSync): string[] {
  try {
    return readDirectory(installedDirectory).map(String);
  } catch {
    return [];
  }
}

/** Long enough to be unambiguous in a repository this size, short enough to read in a one-line problem. */
const SHORT_SHA_LENGTH = 12;

/**
 * THE ONE FACT EVERY ORPHAN FINDING MUST CARRY, whichever of the four it is: the reader's misconception
 * is that deleting the file stopped the schedule, and it is the same misconception in all four.
 */
const STILL_RUNNING = "A unit file is not a schedule: removing one from the repository does not "
  + "uninstall it, so this is still running on whatever schedule it had -- and if something replaced "
  + "it, both are now firing.";

/** ONE ORIGIN, ONE FINDING -- the four states and nothing else.
 * @param unit the unit file the orphan finding is about
 * @param origin @returns {Finding} */
function orphanFinding(unit: string, origin: OrphanOrigin): Finding {
  if (origin.state === "retired") return retiredFinding(unit);
  if (origin.state === "unmerged") return unmergedRefFinding(unit, origin.sha);
  return unknownOriginFinding(unit, { never: origin.state === "never" });
}

/**
 * THE ONE ORPHAN WHOSE REMEDY IS THE PLAIN REMEDY. A commit here deleted the unit file, so removing it
 * from the host is what somebody already decided -- and this is the branch that must stay off both
 * do-not-run lists, or the warning fires on every report and therefore on none.
 * @param unit @returns {Finding}
 */
function retiredFinding(unit: string): Finding {
  return { unit, problem: "ORPHANED -- RETIRED HERE",
    detail: `installed on this host and NO LONGER SHIPPED by this repository: a commit deleted its `
      + `unit file, so retiring it was the intent. ${STILL_RUNNING} \`pnpm run host:install\` removes it.` };
}

/**
 * SHIPPED, JUST NOT HERE YET -- AND THE REMEDY IS THE OPPOSITE ONE (#2013).
 *
 * The other two "not in this tree" findings send the reader to read the unit and its journal and decide
 * whether it is dead, because the repository has nothing to say about it. Here the repository has a
 * COMMIT to say about it, so that instruction would be a waste of an hour ending at a pull request that
 * was already open. `host:install` is still the wrong command -- it copies this tree over the host, and
 * the unit is not in THIS tree, so it would delete a unit whose own PR is in flight -- but it is wrong
 * for a reason with an expiry date, and the finding says which.
 * @param unit the unit file the orphan finding is about
 * @param sha the commit that adds the unit file on an unmerged ref
 */
function unmergedRefFinding(unit: string, sha: string): Finding {
  const short = sha.slice(0, SHORT_SHA_LENGTH);
  return { unit, shippedOnRef: short,
    problem: `ORPHANED -- SHIPPED ON AN UNMERGED REF ${short}`,
    detail: `installed on this host and NOT in THIS checkout's tree -- but commit ${short} ADDS its unit `
      + "file on a ref this checkout has not merged, so this is not a hand-installed mystery: it is "
      + `about to be ours. ${STILL_RUNNING} DO NOT reach for \`pnpm run host:install\` yet: that command `
      + "copies this tree over the host, and the unit is not in this tree, so it would DELETE a unit "
      + `whose own pull request is open. \`git branch -a --contains ${short}\` names the ref carrying it; `
      + "merge that and THEN run `pnpm run host:install`. The remedy here is to MERGE, not to read a "
      + "journal and work out whether it is dead (#2013)." };
}

/**
 * THE TWO ORPHANS THIS REPOSITORY CAN SAY NOTHING ABOUT -- no ref adds the file, or the history could not
 * be read at all. Since #2013 the `never` half is EARNED rather than inferred: it is the answer to
 * `git log --all --diff-filter=A`, an addition question, where it used to be read off a deletion one.
 * @param unit @param {boolean} never @returns {Finding}
 */
function unknownOriginFinding(unit: string, { never }: UnknownOriginInput): Finding {
  return { unit, removesUnit: true,
    problem: never ? "ORPHANED -- NEVER SHIPPED HERE" : "ORPHANED -- HISTORY UNREADABLE",
    detail: `installed on this host and NOT SHIPPED by this repository -- and ${never ? NEVER_SHIPPED_READING : HISTORY_UNREADABLE_READING}. `
      + `${STILL_RUNNING} DO NOT reach for \`pnpm run host:install\`: that command DELETES it, and a unit `
      + "the repository never had is exactly the kind that is still doing something nobody here knows "
      + "about (#1993 -- this is how the live daily board dispatch came to be offered for deletion). "
      + "Read the unit and its journal first; then either ship it under packages/agent-org/host/ or "
      + "confirm it is dead." };
}

const NEVER_SHIPPED_READING = "NO COMMIT ON ANY REF HERE EVER SHIPPED IT, so it was installed by hand and this tree has never "
  + "been able to see what it does";

const HISTORY_UNREADABLE_READING = "this checkout's history could not be read, so whether it was ever ours is UNKNOWN";
