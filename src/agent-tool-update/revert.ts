/** REVERT, then read back: every touched tool is put back, and the versions are read again to see that each did. */
import type { Dependencies } from "../agents/agent-tool-update.types.ts";
import { describe } from "./host-seams/cause-words.ts";
import type { Tool, Versions } from "./index.types.ts";
import type { RevertReadBack, RevertToolOptions, StillAfterRevertOptions } from "./revert.types.ts";

/**
 * REVERT every touched tool, newest first, then READ BACK. Every touched tool is reverted, so the set stays one version-set.
 * The chairman's fix-forward rule is for code: a tool version is not a commit, and the previous release directories are still on disk.
 * @param dependencies the seams the revert and the read back go through
 * @param touched the tools a run moved, a failed install included
 * @param before the versions the run started from
 * @returns the reverts the installer refused, and the tools that still do not read their old version.
 */
export function revertAndReadBack(dependencies: Dependencies, touched: readonly Tool[], before: Versions): RevertReadBack {
  const refused = revertAll(dependencies, touched, before);
  return { refused, still: stillAfterRevert({ dependencies, touched, before, refused }) };
}

/**
 * Reverts each touched tool, newest first, and returns the reverts the installer refused.
 * @param dependencies the seams the reverts go through
 * @param touched the tools a run moved, a failed install included
 * @param before the versions the run started from
 */
function revertAll(dependencies: Dependencies, touched: readonly Tool[], before: Versions): string[] {
  const refused: string[] = [];
  for (const tool of [...touched].toReversed()) {
    const refusal = revertTool({ dependencies, tool, before });
    if (refusal !== null) refused.push(refusal);
  }
  return refused;
}

/**
 * Reverts one tool to its version before the run.
 * @param options the seams, the tool and the versions the run started from
 * @param options.dependencies the seams the revert goes through
 * @param options.tool the tool to revert
 * @param options.before the versions the run started from
 */
function revertTool({ dependencies, tool, before }: RevertToolOptions): string | null {
  try {
    dependencies.revert(tool, before[tool]);
    return null;
  } catch (error) {
    return `${tool} (${describe(error)})`;
  }
}

/**
 * The touched tools that still do not read their version from before the run, or the words of why the versions could not be read back after the revert.
 * @param options the seams, the touched tools, the versions the run started from and the reverts refused
 * @param options.dependencies the seams the read back goes through
 * @param options.touched the tools a run moved, a failed install included
 * @param options.before the versions the run started from
 * @param options.refused the reverts the installer refused
 */
function stillAfterRevert({ dependencies, touched, before, refused }: StillAfterRevertOptions): string[] {
  try {
    const after = dependencies.installed();
    return touched.filter((t) => after[t] !== before[t] && refused.every((r) => !r.startsWith(t))).map((t) => `${t} reads ${after[t]}, not ${before[t]}`);
  } catch (error) {
    return [`the versions could not be read back after the revert (${describe(error)})`];
  }
}
