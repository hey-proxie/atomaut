/**
 * THE STATE DIRECTORY OF A TEST RUN, for a host that declares none (HEY-96).
 *
 * The host the runner lays declares a `stateDir`, but many tests write a host file of their own that declares none and keep the `HOME` of the run, which
 * is its own empty directory (A11-587; before that it was the machine's, whose `.cache/atomaut` is the live state). The runner names both here (`test-host.ts`), and `stateEntryPath` asks. A `HOME` a test made
 * up is that test's own directory, so it is left as it is.
 *
 * IT IMPORTS NOTHING, because `test-host.ts` reads it before the project may be resolved.
 */

/** The run's state directory, set by the runner. */
export const TEST_STATE_DIR_ENV = "ATOMAUT_TEST_STATE_DIR";
/** The `HOME` the run laid for itself (`test-host.ts`, A11-587). A host a test writes with no `stateDir` resolves to the run's state directory while `HOME` is this one. */
export const TEST_RUN_HOME_ENV = "ATOMAUT_TEST_RUN_HOME";

/**
 * The state directory of the test run `env` belongs to, when `home` is the run's own or `HOME` is unset. Undefined outside a test run and for any other home.
 * @param home the home directory asked about, or undefined when HOME is unset
 * @param environment the environment the test run was given
 */
export function testRunStateDirectory(home: string | undefined, environment: Record<string, string | undefined>): string | undefined {
  return home === undefined || home === environment[TEST_RUN_HOME_ENV] ? environment[TEST_STATE_DIR_ENV] : undefined;
}
