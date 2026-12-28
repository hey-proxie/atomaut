/**
 * The findings for hand-placed copies of scripts the repository now ships, each compared with the shipped copy.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { binDirectory, PLUGIN_HOST_DIR, SHIPPED_DIR, shippedHostScripts, shippedScriptDirectory, textOf } from "../shipped-unit-texts-and-declarations.ts";
import type { Finding } from "./index.types.ts";
import type { SupersededComparisonInput, SupersededScriptsDependencies, SupersededWhere } from "./superseded-host-scripts.types.ts";

/**
 * A HAND-PLACED COPY OF A SCRIPT THIS REPOSITORY NOW SHIPS -- #1998.
 *
 * THE UNITS ARE COPIED AND THE SCRIPTS ARE NOT, and that asymmetry is a decision rather than an
 * oversight. systemd will not read a unit out of the tree, so `~/.config/systemd/user` holds a copy and
 * `unitState`'s CURRENT question exists to report its drift. Nothing makes that demand of a program:
 * `a11ign-board-report.service` runs `packages/agent-org/host/board-report-dispatch.sh` where it sits,
 * exactly as `a11ign-work-tick.service` runs `work-tick.ts` where it sits. So there is no CURRENT
 * question to ask about a script -- there is only one copy, and a merged edit is live at the next
 * firing rather than at the next `host:install`, which is #1858's whole finding pointing the other way.
 *
 * WHAT THAT LEAVES, AND IT IS THIS CHECK. The copy at `~/.local/bin/board-report-dispatch.sh` that the
 * unit used to start is still on disk, inert, with nothing pointing at it and nothing watching it. A
 * reader who finds it will reasonably believe it is what runs; an editor of it will change nothing and
 * be told nothing. So the answer to "can `host:check` tell whether the installed script matches the
 * shipped one" is yes, and it also says the more useful thing: that there should not be an installed
 * one at all.
 *
 * NOT REMOVED BY THE REMEDY, deliberately. `host:install` deletes orphaned UNITS because this
 * repository owns `~/.config/systemd/user`'s `a11ign-*`; it owns nothing in `~/.local/bin`, which also
 * holds `gh`, `gh-real` and `herdr`. A remedy that reached in there would be this file's own
 * conservative doctrine pointed the wrong way, so the report says to read it and remove it by hand.
 * @param dependencies the shipped units, and the folders and readers the leftover copies are found through
 */
export function supersededHostScripts(dependencies: SupersededScriptsDependencies = {}): Finding[] {
  const { shippedDir: shippedDirectory = SHIPPED_DIR, scriptDir: scriptDirectory = binDirectory(dependencies), readDir: readDirectory = readdirSync, read = readFileSync,
    exists = existsSync } = dependencies;
  return shippedHostScripts({ directory: shippedDirectory, read: readDirectory })
    .filter((name) => exists(join(scriptDirectory, name)))
    .map((name) => supersededFinding(name, scriptDirectory, comparisonOf(name, { shippedDirectory, scriptDirectory, read })));
}

/**
 * How a leftover copy compares with the shipped one of the same name, and the tool directory that holds the shipped one.
 * @param name the leftover script's file name
 * @param input the folders and the reader the two copies are read through
 * @param input.shippedDirectory the folder the shipped units are in
 * @param input.scriptDirectory the folder the leftover copy sits in
 * @param input.read the reader of the two copies
 */
function comparisonOf(name: string, { shippedDirectory, scriptDirectory, read }: SupersededComparisonInput): SupersededWhere {
  const shippedFolder = shippedScriptDirectory(shippedDirectory, name);
  return {
    same: textOf(join(shippedFolder, name), read) === textOf(join(scriptDirectory, name), read),
    shipped: shippedFolder === PLUGIN_HOST_DIR ? "plugins/github/host" : "host",
  };
}

/**
 * IDENTICAL AND DIVERGED ARE DIFFERENT FINDINGS, because only one of them can be removed without
 * reading it. An identical leftover is a second copy with no check on it; a diverged one means somebody
 * edited one of the two, and which one holds the change is a question this file cannot answer.
 * @param name the leftover's file name
 * @param scriptDirectory the folder the leftover copy sits in
 * @param where the leftover's comparison with the shipped copy
 * @param where.same whether the leftover is identical to the shipped copy
 * @param where.shipped the tool's directory that holds the script, `host` or `plugins/github/host`
 */
function supersededFinding(name: string, scriptDirectory: string, where: SupersededWhere): Finding {
  const { same, shipped } = where;
  const path = `${scriptDirectory}/${name}`;
  return { unit: path, supersededScript: path,
    problem: same ? "SUPERSEDED COPY -- IDENTICAL FOR NOW" : "SUPERSEDED COPY -- ALREADY DIVERGED",
    detail: `packages/agent-org/${shipped}/${name} is the copy the unit starts; this one is left over from `
      + `before this repository shipped it, and nothing starts it. ${same
        ? "It matches the shipped file TODAY, which is the only day anything guarantees -- it is a "
        + "second copy with no check on it, and an edit to it would look like it was doing something."
        : "It ALREADY DIFFERS from the shipped file, so one of the two has been edited since. Read the "
        + "diff before removing it: the change may be one the shipped copy still needs."}` };
}
