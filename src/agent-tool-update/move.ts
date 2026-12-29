/** MOVE, then read back: the tools are installed one by one, and the versions are read again to see that each took. */
import type { Dependencies, Plan } from "../agents/agent-tool-update.types.ts";
import { describe } from "./host-seams/cause-words.ts";
import type { InstallToolOptions, MoveErrorOptions, MoveOutcome } from "./move.types.ts";

/**
 * MOVE, tool by tool, then READ BACK. The tools that were TOUCHED are the ones a revert undoes, a failed install included: a half-written install is not the version it was.
 * `touched` collects them as the move goes. An installer that exits 0 and leaves the old version is a failed move, not a kept one.
 * @param dependencies the seams the move and the read back go through
 * @param plan the versions the run moves between
 * @returns what went wrong, or `null` when every moved tool reads its target back, and the tools that were touched.
 */
export function moveAndReadBack(dependencies: Dependencies, plan: Plan): MoveOutcome {
  const { moveError, touched } = installAll(dependencies, plan);
  return { moveError: moveError === null ? readBackError(dependencies, plan) : moveError, touched };
}

/**
 * Installs each tool to move, in order, and stops at the first one that fails. `touched` is every tool up to and including that one.
 * @param dependencies the seams the installs go through
 * @param plan the versions the run moves between
 */
function installAll(dependencies: Dependencies, plan: Plan): MoveOutcome {
  for (const [index, tool] of plan.toMove.entries()) {
    const failure = installTool({ dependencies, plan, tool });
    if (failure !== null) return { moveError: failure, touched: plan.toMove.slice(0, index + 1) };
  }
  return { moveError: null, touched: [...plan.toMove] };
}

/**
 * Installs one tool to its target.
 * @param options the seams, the plan and the tool
 * @param options.dependencies the seams the install goes through
 * @param options.plan the versions the run moves between
 * @param options.tool the tool to install
 */
function installTool({ dependencies, plan, tool }: InstallToolOptions): string | null {
  try {
    dependencies.move(tool, plan.target[tool], plan.before[tool]);
    return null;
  } catch (error) {
    return `${tool} did not install ${plan.target[tool]} (${describe(error)})`;
  }
}

/**
 * What the read back found after the installs, or the words of why the versions could not be read back.
 * @param dependencies the seams the read back goes through
 * @param plan the versions the run moves between
 */
function readBackError(dependencies: Dependencies, plan: Plan): string | null {
  try {
    return moveErrorAfterInstall({ dependencies, toMove: plan.toMove, target: plan.target });
  } catch (error) {
    return `the versions could not be read back (${describe(error)})`;
  }
}

function moveErrorAfterInstall({ dependencies, toMove, target }: MoveErrorOptions): string | null {
  const now = dependencies.installed();
  const wrong = toMove.filter((t) => now[t] !== target[t]);
  if (wrong.length > 0) return `${wrong.map((t) => `${t} reads ${now[t]}, not ${target[t]}`).join("; ")} after the installer said it was done`;
  return null;
}
