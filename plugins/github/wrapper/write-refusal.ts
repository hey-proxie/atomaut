import { userInfo } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

import type { WrapperWrite } from "../../../src/plugins/contracts/code-host.ts";
import { WRAPPER_SCRIPT_DEFAULTS, wrapperRoles } from "./rendered-text.ts";

/** The real home's `.local/bin`, found by the account's home and NOT by `$HOME`, which a test overrides (the incident's `binDir` came in through a copied host file). */
const realBinDirectory = (): string => join(userInfo().homedir, ".local", "bin");

/**
 * Why `write.text` may not be written, each with its reason, in this order:
 *   1. (a test run) the target is inside the real home's bin directory;
 *   2. (production, not a test run) the text runs its minter from a temporary directory;
 *   3. the text has no App role table at all;
 *   4. the text names no App while the host declares `github-apps` roles (the render is broken, or the declaration is not the host's);
 *   5. the text names no App and the installed copy names some, unless `allowNoApps` (the downgrade: the incident's case, which `host:install --allow-no-apps` takes).
 * Every path that puts the wrapper on the host asks this first, since a copy that names no App mints no token. A test run skips the temporary-directory check, since its fixtures render from temporary checkouts, and the real-bin check guards the machine's own wrapper instead.
 *
 * @param write the write that may be refused
 * @param write.target the path the wrapper would be written to
 * @param write.text the wrapper's text to write
 * @param write.installed the installed copy's text, or null when there is none
 * @param write.allowNoApps whether the host really dropped its Apps
 * @param write.under whether this is a test run
 * @param write.realBin the real home's bin directory
 * @param declared the roles the host declares as Apps
 */
export function refusalOf({ target, text, installed, allowNoApps, under = process.env.ATOMAUT_UNDER_TEST === "1", realBin = realBinDirectory() }: WrapperWrite, declared: readonly string[]): string | null {
  if (under && isInside(realBin, target)) {
    return "a test run may not write the real home's bin directory: a test takes its bin directory from a fixture";
  }
  const scratch = temporaryDefault(text);
  if (!under && scratch !== null) return `the wrapper runs ${scratch}, which is in a temporary directory, so it was rendered from a scratch checkout`;
  const rendered = wrapperRoles(text);
  if (rendered === null) return "the rendered text has no App role table to check";
  if (rendered.length === 0 && declared.length > 0) return `host.json declares github-apps roles (${declared.join(", ")}), but the rendered wrapper names none`;
  if (!allowNoApps && rendered.length === 0) return droppedAppsRefusal(installed);
  return null;
}

function droppedAppsRefusal(installed: string | null): string | null {
  const named = installed === null ? [] : wrapperRoles(installed) ?? [];
  if (named.length === 0) return null;
  return `the rendered wrapper names no App role and the installed one names ${named.join(", ")}: that drops their identity. `
    + "`host:install --allow-no-apps` writes it, for a host that really dropped its Apps";
}

/** Whether `target` is `directory` or somewhere under it. */
function isInside(directory: string, target: string): boolean {
  const from = relative(resolve(directory), resolve(target));
  return from !== "" && !from.startsWith("..") && !isAbsolute(from);
}

/**
 * The first path a rendered wrapper defaults into `/tmp`, or `null`: the scratch-checkout wrapper the incident's copy was (`/tmp/claude-1000/...`). It is the system
 * `/tmp` and not `os.tmpdir()`, because a test run's own temporary directory is a fixture's, and every such fixture renders from one.
 *
 * @param text the rendered wrapper's text
 */
function temporaryDefault(text: string): string | null {
  const temporary = resolve("/tmp");
  for (const [, value] of text.matchAll(WRAPPER_SCRIPT_DEFAULTS)) {
    if (value === temporary || value.startsWith(`${temporary}/`)) return value;
  }
  return null;
}
