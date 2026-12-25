/** The gate's release-behind-main facts, read at most once an hour through the gate's `gh`. */
import { homeProjectDeclaration } from "../../../project/project-config.ts";
import { cachedReleaseBehind, npmRegistryRead, readReleaseBehind } from "../../../trunk/release-behind-main.ts";
import { REVIEWER_STATE_DIR } from "../../vocabulary.ts";
import { defaultRun } from "./gh-runs.ts";

/**
 * #4128: THE RELEASE-BEHIND-MAIN FACTS, at most once an hour (see the comment in `GH_READS`). Through `defaultRun`, the identity the tick already reads as and never another config.
 * @param [where] the directory the hour's facts are kept in; the tick's own unless a caller (a live run) must not write the tick's
 * @param where.stateDir the state directory the hour's facts are kept in
 * @returns `null` is a declaration that will not parse, a stated gap
 */
export function releaseBehindNow({ stateDir = REVIEWER_STATE_DIR }: { stateDir?: string; } = {}): import("../../../trunk/release-behind-main.types.ts").RepositoryFact[] | null {
  try {
    const repositories = homeProjectDeclaration().dora;
    return cachedReleaseBehind({ stateDir, now: Date.now(), read: () => readReleaseBehind({ gh: defaultRun, registry: npmRegistryRead, repositories }) });
  } catch (err) {
    process.stderr.write(`org-health: release-behind-main could not list the dora repositories (${String((err as any)?.message ?? err).split("\n")[0]})\n`);
    return null;
  }
}
