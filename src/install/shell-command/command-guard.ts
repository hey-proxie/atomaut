// @ts-check
import type { CopyComparison } from "../tool-copy/index.types.ts";
import { currentLink } from "../tool-copy/tool-versions.ts";

/**
 * The commands the guard covers, which change the install or the services. `src/bin.ts` calls the guard once, so the three cannot drift apart.
 */
export const GUARDED = ["update", "host:install", "start"] as const;
export const OVERRIDE_FLAG = "--allow-older-copy";

/** Whether `command` is one of the three the guard covers. */
export const isGuarded = (command: string): boolean => (GUARDED as readonly string[]).includes(command);

export type Guarded = Readonly<{ command: string; argv: readonly string[]; copyRoot: string; tool: string; binDir: string; compare: (copyRoot: string) => CopyComparison }>;

/**
 * Whether `command` may run from this copy. PURE over `compare`.
 * A copy older than this guard has none: doctor's `atomaut command` row and the end-of-install check cover that case.
 * A copy not shown to be newer is refused, and only these commands run the git comparison, so the others start as fast as before.
 * @param guarded the command with its arguments, the copy's folder, the installed tool's folder, the bin folder and the comparison
 * @param guarded.command the command name as typed
 * @param guarded.argv the arguments after the program name, override flag included
 * @param guarded.copyRoot the folder of the copy that is running
 * @param guarded.tool the install directory `<agent-org home>/tool`, which holds `current`
 * @param guarded.binDir the folder holding the `atomaut` launcher
 * @param guarded.compare how the copy compares with the installed tool
 * @returns `run` with the arguments the program should get (the override flag removed), or a `refusal` to print with exit 2
 */
export function guardCopy({ command, argv, copyRoot, tool, binDir, compare }: Guarded): { run: string[] } | { refusal: string } {
  const overridden = argv.includes(OVERRIDE_FLAG);
  const rest = argv.filter((arg) => arg !== OVERRIDE_FLAG);
  if (!isGuarded(command)) return { run: [...argv] };
  if (overridden) return { run: rest };
  const comparison = compare(copyRoot);
  if (comparison.kind !== "older" && comparison.kind !== "unknown") return { run: rest };
  const invocation = invocationOf(command, rest.slice(1));
  return {
    refusal: `atomaut ${command}: refused: this ran ${whichCopy(copyRoot, comparison)}. Run \`${binDir}/atomaut ${invocation}\`, or \`node ${currentLink(tool)}/src/bin.ts ${invocation}\`; \`atomaut doctor\` shows what your \`atomaut\` runs. \`${OVERRIDE_FLAG}\` runs it from this copy anyway.`,
  };
}

function invocationOf(command: string, args: readonly string[]): string {
  const words = args.join(" ");
  return `${command}${words === "" ? "" : ` ${words}`}`;
}

/**
 * The words that say which copy ran, set against the installed one.
 * @param copyRoot the folder of the copy that ran
 * @param comparison how that copy compares with the installed tool
 */
function whichCopy(copyRoot: string, comparison: CopyComparison): string {
  if (comparison.kind === "unknown") return `${copyRoot} (${comparison.copy}), whose age against the installed ${comparison.installed} cannot be told: ${comparison.reason}. \`${comparison.fix}\` settles it`;
  if (comparison.kind === "older") return `${copyRoot} (${comparison.copy}), which is not the installed tool and is older than it (${comparison.installed})`;
  return copyRoot;
}
