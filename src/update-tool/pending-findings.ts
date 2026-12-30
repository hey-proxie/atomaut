/** The install a held checkout is waiting for, as `host:check` findings. */

import { join } from "node:path";

import { thrownFields } from "../lib/thrown.ts";
import { chooseReleaseTag } from "../lib/versions/release-tag.ts";
import { gitIn } from "../lib/versions/tool-version.ts";
import type { LostPrograms, PendingFinding, PendingFindingsOptions, PendingFindingsWithRun, ReleaseAndTool } from "../update-tool.types.ts";
import { dependenciesPendingFinding, dependencyDrift } from "./dependency-install.ts";
import { programsLostByMove, readProgramHolders } from "./installed-programs.ts";
import { tagNames } from "./release-to-move.ts";

/**
 * THE INSTALL THE HELD CHECKOUT IS WAITING FOR, as `host:check` findings (`host-units/` adds them to `hostUnitDrift`, so the gate's `hostDriftOrders` wakes `orchestrator` with the
 * unit names from a tick that still runs). The SAME `programsLostByMove` and `dependencyDrift` the move asks, of the release it would pick, so the hold and the report cannot disagree. It
 * clears itself: once the install has rewritten the holders to name programs the release HAS, or `node_modules` holds the dependencies it declares, the next update advances.
 * A dependency finding is one `package.json` finding naming the command; `update-tool` runs that install itself on every tick, so it stands only after that install failed.
 *
 * THE REMEDY NAMES A FRESH TREE AT THE RELEASE because the installer must render from the NEW units and the checkout is the OLD tree; advancing first is the incident. The install and the
 * advance are ONE command line, to keep the window in which the units name programs the old tree lacks to seconds with a session awake. The install from the fresh tree is the unattended one, because
 * the `gh` wrapper is written only by the tool the host file names (HEY-428): that run installs the units and the launcher past the refusal and may exit 1. So the advance does not wait on its exit:
 * `update-tool` holds the checkout itself while anything installed still names a program the release lacks. The full install then runs from the advanced checkout, which writes the wrapper.
 *
 * `[]` ALSO WHEN IT COULD NOT LOOK (a checkout git cannot read), SAID on stderr: this finding is raised on evidence, and its absence is not a clean reading.
 * @param where what the host installed, and the checkout of the tool
 * @param where.tool the tool's checkout
 * @param where.toolVersion `"latest"`, or the release tag to hold the host at (`host.json`)
 * @param where.binDir the directory the installed launcher is in
 * @param where.prefix the prefix of the installed units' names
 * @param where.installedDir the directory the installed units are in
 * @param where.read how a file is read; `readFileSync` by default
 * @param where.readDir how a directory is listed; `readdirSync` by default
 * @param where.run git, run in `tool`; `gitIn(tool)` by default
 * @returns
 */
export function installPendingFindings({ tool, toolVersion, binDir, prefix, installedDir, read, readDir, run = gitIn(tool) }: PendingFindingsOptions): PendingFinding[] {
  try {
    return pendingFindingsOf({ tool, toolVersion, binDir, prefix, installedDir, read, readDir, run });
  } catch (error) {
    process.stderr.write(`CANNOT TELL whether a host install is pending (${String(thrownFields(error).message ?? error).split("\n", 1)[0]}).\n`);
    return [];
  }
}

function pendingFindingsOf({ tool, toolVersion, binDir, prefix, installedDir, read, readDir, run }: PendingFindingsWithRun): PendingFinding[] {
  const tag = chooseReleaseTag(tagNames(run), toolVersion);
  if (tag === null) return [];
  const holders = readProgramHolders({ installedDir, prefix, launcher: join(binDir, "atomaut") }, { read, readDir });
  const drift = dependencyDrift({ root: tool, tag, run });
  return [...programsLostByMove({ tag, holders, root: tool, run }).map((lost) => hostInstallPendingFinding(lost, { tag, tool })),
    ...(drift.length > 0 ? [dependenciesPendingFinding(drift, { tag, tool })] : [])];
}

/**
 * @param lost @param {{ tag: string, tool: string }} where @returns {{ unit: string, problem: string, detail: string }}
 * @param lost.holder the holder
 * @param lost.programs the programs
 */
function hostInstallPendingFinding({ holder, programs }: LostPrograms, { tag, tool }: ReleaseAndTool): PendingFinding {
  const fresh = `${tool}-install-${tag}`;
  return { unit: holder, problem: "host-install-pending",
    detail: `it runs ${programs.join(", ")}, which release ${tag} deletes or renames, so \`update-tool\` HOLDS the tool's checkout (${tool}) where it is and the unit still works. `
      + "THE CHECKOUT MAY NOT BE ADVANCED FIRST: that is the tick crash of 2026-10-09. Install from a fresh tree at the release, then advance, as ONE command line: "
      + `\`git -C ${tool} worktree add --detach ${fresh} refs/tags/${tag} && (cd ${fresh} && node src/commands/host-units-cli.ts --install --unattended); (cd ${tool} && node src/update-tool.ts && node src/commands/host-units-cli.ts --install)\`, `
      + `then \`git -C ${tool} worktree remove --force ${fresh}\`. Post whether a REMOVED line appeared. This finding clears when the installed units and launcher name programs the release has.` };
}
