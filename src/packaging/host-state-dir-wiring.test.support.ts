/** Test support: what `host-state-dir-wiring.test.ts` and its end-to-end file both use. */
import { fileURLToPath } from "node:url";

export const SRC = fileURLToPath(new URL("../", import.meta.url));
export const FIXTURE_HOME = "/home/fixture";
export const DEFAULT_STATE = `${FIXTURE_HOME}/.cache/atomaut`;
export const FIXTURE_STATE_DIR = "/srv/acme/state";
/** The fixture project's checkout. It does not exist, and `project-config.ts` now reads `project.json` from the primary's checkout
 * (#2873), so `readFourUnder` swaps in a checkout that does: this file reads the four paths, not the vocabulary. */
export const FIXTURE_CHECKOUT = "/srv/acme/repos/widgets";

/**
 * A host that is nothing like a11ign's, with or without a `stateDir`.
 *
 * @param extra the fields added to the fixture host, over its defaults
 */
export const fixtureHost = (extra: Record<string, unknown> = {}) => JSON.stringify({
  schema: 1, home: "/srv/acme", binDir: "/srv/acme/bin", primary: "widgets",
  projects: [{ id: "widgets", checkout: FIXTURE_CHECKOUT }],
  gh: { workers: "/srv/acme/workers", leads: "/srv/acme/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
  ...extra,
});
