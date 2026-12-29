/**
 * The `--parent` and `--roadmap` arguments of a filing.
 */
import { flagValue } from "../../lib/cli-flags.ts";
import type { ParentRef } from "./parent-and-roadmap-arguments.types.ts";

/**
 * @param parent a `--parent` value: `516`, `#516`, a GitHub issue URL or `owner/repo#516`
 * @param repository the tracker the row is filed in
 * @returns the repository and number the parent names, or null
 */
export function parentRef(parent: string, repository: string): ParentRef | null {
  const value = parent.trim();
  const bare = /^#?(\d+)$/.exec(value);
  if (bare) return { repo: repository, number: Number(bare[1]) };
  const url = /^https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)\/?$/.exec(value);
  if (url) return { repo: url[1], number: Number(url[2]) };
  const qualified = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(value);
  return qualified ? { repo: qualified[1], number: Number(qualified[2]) } : null;
}

/**
 * The `--parent` value in either spelling `gh` takes (`--parent=X`, `--parent X`), or `null`; the last one given wins, as `gh` takes it.
 * @param argv the arguments the filing was asked with
 * @returns the parent value, or null when none was given
 */
export function parentFromArgv(argv: string[]): string | null {
  let found: string | null = null;
  for (const [argumentIndex, argument] of argv.entries()) {
    if (argument.startsWith("--parent=")) found = argument.slice("--parent=".length);
    else if (argument === "--parent") found = argv[argumentIndex + 1] ?? "";
  }
  return found;
}

/**
 * @param argv the arguments the filing was asked with
 * @returns the `--roadmap=` value, `null` when the flag is absent
 */
export function roadmapFromArgv(argv: string[]): string | null {
  return flagValue(argv, "roadmap") ?? null;
}
