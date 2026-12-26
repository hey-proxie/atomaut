/**
 * What the work-gate readers' tests share: the `decide` they call, with the logins a test org declares, and the skip reason that keeps the tests reading a11ign's own checkout off the fixture project.
 */
import { decide as decideOnHost } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { PROJECT_TREE_ENV } from "../../test-host/test-host-project-tree.ts";

/**
 * #1651: these subtests read a11ign's own checkout -- its roster, its cause plugins, its CI job names, its shipped host units and its role
 * briefs (docs/project-tree-dependency.md, row 1651). The fixture project carries none of them, so they skip there and run wherever the
 * tracked `packages/` tree is present.
 *
 * HEY-76: a checkout named on purpose that is not a11ign's would skip every one of them and pass, so the "RAN" test in `work-gate-a11ign-readers.test.ts` fails there instead. The
 * variable is in that test's NAME because rstest lists a skipped test by name and drops its reason.
 */
export const NOT_A11IGN = "the fixture project is not a11ign's checkout: these read a11ign's roster (worker-capture, worker-5, worker-2879), its fleet-batch-due cause, its ci.yml, its shipped host units or a role brief, none of which the fixture tree carries"
  + `: run these with ${PROJECT_TREE_ENV}=<a checkout of the project> (docs/project-tree-dependency.md)`;
export const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false : NOT_A11IGN;

/**
 * The logins the drafts below are written by, given to every `decide` here so no test reads the host to learn who the org declares.
 * An explicit `identities:` still wins.
 */
const TEST_IDENTITIES = { exact: ["a11ign-ai-workers", "worker-judge", "worker-1", "worker-tooling"], pattern: [] };
export const decide = (arguments_: Parameters<typeof decideOnHost>[0]) => decideOnHost({ identities: TEST_IDENTITIES, ...arguments_ });
