// @ts-check
/** Apart from `paths.ts`, which the messaging ledger's path reads and so may not reach the provider registry (HEY-600). */
import { isAbsolute, join } from "node:path";

import { resolveKnownProviders } from "../../ticket-mode/providers/providers.ts";
import type { DeclaredGhSettings } from "../paths.types.ts";

/**
 * The `gh` account directory the host file declares for workers, `<gh.workers>/gh`, or null when it declares none. An org host routes every `gh`
 * through a wrapper (`plugins/github/wrapper/gh`) that refuses a call with no workspace id and no `GH_CONFIG_DIR`, so a `ticket:*` command run from a plain shell,
 * or a service, must name the same account the workers use (measured 2026-10-17: `atomaut ticket:review <pr>` from an ssh shell could not read
 * the pull request). A laptop's host file declares no `gh`, and its `gh` is the person's own.
 * @param hostText the host file's text, or null when it cannot be read
 */
export function hostGhConfigDirectory(hostText: string | null): string | null {
  return hostText === null ? null : declaredGhConfigDirectory(hostText);
}

/**
 * `resolveKnownProviders` reads `gh` from the code host's block, or from where it lived before, which is the same account.
 * @param hostText the host file's text
 */
function declaredGhConfigDirectory(hostText: string): string | null {
  try {
    const workers = (resolveKnownProviders(JSON.parse(hostText)).blocks.codeHost.settings.gh?.value as DeclaredGhSettings | undefined)?.workers;
    return typeof workers === "string" && isAbsolute(workers) ? join(workers, "gh") : null;
  } catch {
    return null;
  }
}
